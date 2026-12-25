import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { captureEvents, createTestApp, destroyTestApp, silenceConsole } from '../test/helpers.js';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseIngredient, resolveOne, run } from './run.js';

let server;
let url;

let backupDir;

beforeEach(async () => {
  silenceConsole();
  backupDir = await mkdtemp(join(tmpdir(), 'groceries-cli-backups-'));
  const app = createTestApp({ backup: { dir: backupDir, intervalHours: 0, keep: 14 } });
  server = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  url = `http://127.0.0.1:${server.address().port}`;
});

afterEach(async () => {
  await new Promise((resolve) => server.close(resolve));
  destroyTestApp();
  await rm(backupDir, { recursive: true, force: true });
  vi.restoreAllMocks();
});

let dir;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'groceries-cli-'));
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

/** Run the CLI against the test server and collect its output. */
async function cli(...argv) {
  return cliWith({}, ...argv);
}

async function cliWith(io, ...argv) {
  const stdout = [];
  const stderr = [];
  const code = await run(argv, {
    out: (text) => stdout.push(text),
    err: (text) => stderr.push(text),
    env: { GROCERIES_URL: url },
    tmpDir: dir,
    stdinIsTTY: true,
    ...io,
  });
  return { code, out: stdout.join('\n'), err: stderr.join('\n') };
}

const json = async (...argv) => JSON.parse((await cli(...argv, '--json')).out);

describe('help and usage', () => {
  it('prints help with no command', async () => {
    const { code, out } = await cli();
    expect(code).toBe(0);
    expect(out).toContain('Usage: groceries <command>');
  });

  it('rejects an unknown command with exit code 2', async () => {
    const { code, err } = await cli('fly');
    expect(code).toBe(2);
    expect(err).toContain('Unknown command "fly"');
  });

  it('rejects unknown options', async () => {
    const { code, err } = await cli('list', '--bogus');
    expect(code).toBe(2);
    expect(err).toContain('--bogus');
  });

  it('explains when the server cannot be reached', async () => {
    const errors = [];
    const code = await run(['list', '--url', 'http://127.0.0.1:1'], {
      out: () => {},
      err: (text) => errors.push(text),
      env: {},
    });
    expect(code).toBe(1);
    expect(errors.join('\n')).toContain('Could not reach the Groceries server at http://127.0.0.1:1');
  });
});

describe('the list', () => {
  it('adds items with auto-categorisation and lists them by category', async () => {
    const { code, out } = await cli('add', 'Milk', 'Bread');
    expect(code).toBe(0);
    expect(out).toContain('Added Milk');
    expect(out).toContain('Added Bread');

    const items = await json('list');
    expect(items.map((i) => i.name).sort()).toEqual(['Bread', 'Milk']);
  });

  it('broadcasts changes so open apps update live', async () => {
    const { events } = await captureEvents(() => cli('add', 'Apples'));
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ type: 'item-created', data: { name: 'Apples' } });
    expect(events[0].changeId).toMatch(/^cli-/);
  });

  it('skips items already on the list, ignoring case and plurals', async () => {
    await cli('add', 'Tomato');
    const { added, skipped } = await json('add', 'tomatoes', 'Basil');
    expect(added.map((i) => i.name)).toEqual(['Basil']);
    expect(skipped.map((i) => i.name)).toEqual(['Tomato']);
    expect(await json('list')).toHaveLength(2);
  });

  it('adds with an amount, note and named category', async () => {
    const { added } = await json('add', 'Oat milk', '--amount', '2L', '--note', 'barista', '--category', 'dairy');
    expect(added[0]).toMatchObject({ amount: '2L', description: 'barista', category_name: 'Dairy & Eggs' });
  });

  it('refuses --amount with more than one item', async () => {
    const { code, err } = await cli('add', 'A', 'B', '--amount', '2');
    expect(code).toBe(2);
    expect(err).toContain('one item at a time');
  });

  it('ticks and unticks by name, and lists ticked items separately', async () => {
    await cli('add', 'Eggs', 'Butter');
    expect((await cli('tick', 'eggs')).out).toBe('Ticked Eggs');

    expect((await json('list')).map((i) => i.name)).toEqual(['Butter']);
    expect((await json('list', '--ticked')).map((i) => i.name)).toEqual(['Eggs']);
    expect(await json('list', '--all')).toHaveLength(2);

    await cli('untick', 'Eggs');
    expect(await json('list')).toHaveLength(2);
  });

  it('reports an ambiguous name with the ids to choose from', async () => {
    await cli('add', 'Green apples', 'Red apples');
    const { code, err } = await cli('tick', 'apple');
    expect(code).toBe(2);
    expect(err).toMatch(/matches more than one item: \d+ \(Green apples\), \d+ \(Red apples\)/);
  });

  it('accepts ids', async () => {
    const { added } = await json('add', 'Rice');
    await cli('tick', String(added[0].id));
    expect(await json('list', '--ticked')).toHaveLength(1);
  });

  it('edits only the fields given', async () => {
    await cli('add', 'Cheese', '--amount', '200g');
    const updated = await json('edit', 'cheese', '--note', 'cheddar');
    expect(updated).toMatchObject({ name: 'Cheese', amount: '200g', description: 'cheddar' });
  });

  it('removes items and clears ticked ones', async () => {
    await cli('add', 'Jam', 'Honey', 'Salt');
    await cli('remove', 'jam');
    await cli('tick', 'honey');
    const { out } = await cli('clear');
    expect(out).toBe('Removed 1 ticked item');
    expect((await json('list', '--all')).map((i) => i.name)).toEqual(['Salt']);
  });

  it('lists categories', async () => {
    const { out } = await cli('categories');
    expect(out).toContain('Fruit & Vegetables');
  });

  it('passes server errors through', async () => {
    const { code, err } = await cli('tick', '999');
    expect(code).toBe(2);
    expect(err).toContain('No item with id 999');
  });
});

describe('recipes and dinners', () => {
  beforeEach(async () => {
    await cli('recipe', 'new', 'Pancakes', '-i', 'flour=2 cups', '-i', 'eggs=2', '--regular');
    await cli('recipe', 'new', 'Tacos', '-i', 'tortillas', '-i', 'beef=500g');
  });

  it('creates, lists and shows recipes', async () => {
    const { out } = await cli('recipes');
    expect(out).toMatch(/\* Pancakes/);
    expect(out).toMatch(/ {2}Tacos/);

    const recipe = await json('recipe', 'show', 'pancake');
    expect(recipe.ingredients.map((i) => [i.name, i.amount])).toEqual([['flour', '2 cups'], ['eggs', '2']]);
  });

  it('puts a recipe on the list and takes it off again', async () => {
    expect((await cli('recipe', 'to-list', 'tacos')).out).toBe('Added 2 items from Tacos');
    expect(await json('list')).toHaveLength(2);
    expect((await cli('recipe', 'off-list', 'tacos')).out).toBe('Removed 2 items from Tacos');
    expect(await json('list')).toHaveLength(0);
  });

  it('marks a regular on and off', async () => {
    expect((await cli('recipe', 'regular', 'tacos')).out).toBe('Tacos is now a regular');
    expect((await cli('recipe', 'regular', 'tacos', 'off')).out).toBe('Tacos is no longer a regular');
  });

  it('suggests dinners from regulars', async () => {
    const { out } = await cli('dinners', 'suggest', '--count', '1');
    expect(out).toContain('Pancakes');
  });

  it('plans dinners with skipped ingredients and recurring items', async () => {
    await cli('recurring', 'add', 'Milk', '--amount', '2L');
    const { code, out } = await cli('dinners', 'plan', 'pancakes', 'tacos', '--skip', 'egg', '--recurring', 'milk');
    expect(code).toBe(0);
    expect(out).toBe('Planned Pancakes, Tacos; added 4 items to the list');

    const names = (await json('list')).map((i) => i.name).sort();
    expect(names).toEqual(['Milk', 'beef', 'flour', 'tortillas']);
  });

  it('rejects a skipped ingredient no chosen recipe uses', async () => {
    const { code, err } = await cli('dinners', 'plan', 'tacos', '--skip', 'flour');
    expect(code).toBe(2);
    expect(err).toContain('No chosen recipe uses "flour"');
  });
});

describe('recurring items', () => {
  it('adds, lists and removes recurring items', async () => {
    await cli('recurring', 'add', 'Bread');
    expect((await cli('recurring')).out).toContain('Bread');
    await cli('recurring', 'remove', 'bread');
    expect((await cli('recurring')).out).toBe('No recurring items.');
  });

  it('surfaces the server rejecting a duplicate', async () => {
    await cli('recurring', 'add', 'Bread');
    const { code, err } = await cli('recurring', 'add', 'breads');
    expect(code).toBe(1);
    expect(err).toContain('already a recurring item');
  });
});

describe('editing', () => {
  it('edits an item amount and moves it to another aisle', async () => {
    await cli('add', 'Yoghurt');
    const updated = await json('edit', 'yoghurt', '--amount', '500g', '--aisle', 'dairy');
    expect(updated).toMatchObject({ amount: '500g', category_name: 'Dairy & Eggs' });
  });

  it('edits a recipe: rename, change an amount, add with a category, remove', async () => {
    await cli('recipe', 'new', 'Pancakes', '-i', 'flour=2 cups@pantry', '-i', 'eggs=2', '-i', 'sugar');
    const recipe = await json(
      'recipe', 'edit', 'pancakes', '--name', 'Fluffy pancakes',
      '-i', 'Flour=3 cups', '-i', 'milk=300ml@dairy', '--remove-ingredient', 'sugar'
    );

    expect(recipe.name).toBe('Fluffy pancakes');
    expect(recipe.ingredients.map((i) => [i.name, i.amount, i.category_name])).toEqual([
      ['Flour', '3 cups', 'Pantry'],
      ['eggs', '2', null],
      ['milk', '300ml', 'Dairy & Eggs'],
    ]);
  });

  it('keeps the regular flag when editing a recipe', async () => {
    await cli('recipe', 'new', 'Tacos', '--regular');
    const recipe = await json('recipe', 'edit', 'tacos', '-i', 'limes=2');
    expect(recipe.is_regular).toBe(1);
  });

  it('reports a missing ingredient to remove', async () => {
    await cli('recipe', 'new', 'Toast', '-i', 'bread');
    const { code, err } = await cli('recipe', 'edit', 'toast', '--remove-ingredient', 'jam');
    expect(code).toBe(2);
    expect(err).toContain('Toast has no ingredient "jam"');
  });

  it('deletes a recipe', async () => {
    await cli('recipe', 'new', 'Soup');
    expect((await cli('recipe', 'delete', 'soup')).out).toBe('Deleted recipe Soup');
    expect((await cli('recipes')).out).toBe('No recipes yet.');
  });

  it('edits a recurring item', async () => {
    await cli('recurring', 'add', 'Milk');
    const updated = await json('recurring', 'edit', 'milk', '--amount', '2L', '--category', 'dairy');
    expect(updated).toMatchObject({ name: 'Milk', amount: '2L', category_name: 'Dairy & Eggs' });
  });

  it('adds, renames, moves and removes categories (aisles)', async () => {
    await cli('categories', 'add', 'Spices');
    await cli('aisles', 'rename', 'spices', 'Herbs & Spices');
    const moved = await json('categories', 'move', 'herbs', '1');
    expect(moved[0].name).toBe('Herbs & Spices');
    expect(moved.map((c) => c.sort_order)).toEqual(moved.map((_, i) => i + 1));

    expect((await cli('categories', 'remove', 'herbs')).out).toContain('Removed category Herbs & Spices');
    expect((await json('categories')).some((c) => c.name === 'Herbs & Spices')).toBe(false);
  });

  it('rejects a position outside the list', async () => {
    const { code, err } = await cli('categories', 'move', 'bakery', '99');
    expect(code).toBe(2);
    expect(err).toContain('from 1 to 10');
  });
});

describe('backup and restore', () => {
  it('exports to stdout and to a file', async () => {
    await cli('add', 'Milk');
    const backup = JSON.parse((await cli('export')).out);
    expect(backup.format).toBe('groceries-backup');
    expect(backup.tables.items.map((i) => i.name)).toEqual(['Milk']);

    const file = join(dir, 'state.json');
    const { out } = await cli('export', file);
    expect(out).toBe(`Saved a backup of 1 list item, 10 categories, 0 recipes, 0 recurring items to ${file}`);
    expect(JSON.parse(await readFile(file, 'utf8')).tables.items).toHaveLength(1);
  });

  it('puts everything back from a file, and saves what it replaced', async () => {
    await cli('add', 'Milk', 'Bread');
    await cli('tick', 'bread');
    const file = join(dir, 'before.json');
    await cli('export', file);

    await cli('remove', 'milk');
    await cli('add', 'Cheese');

    const { code, out, err } = await cli('import', file);
    expect(code).toBe(0);
    expect(out).toBe('Restored 2 list items, 10 categories, 0 recipes, 0 recurring items');
    expect(err).toMatch(/Saved the previous state to .*groceries-before-import-.*\.json/);

    expect((await json('list', '--all')).map((i) => [i.name, i.checked])).toEqual([['Milk', 0], ['Bread', 1]]);

    // The automatic copy undoes the import.
    const [safety] = (await readdir(dir)).filter((f) => f.startsWith('groceries-before-import-'));
    await cli('import', join(dir, safety));
    expect((await json('list')).map((i) => i.name)).toEqual(['Cheese']);
  });

  it('reads a backup piped in on stdin', async () => {
    await cli('add', 'Apples');
    const backup = (await cli('export')).out;
    await cli('remove', 'apples');

    const { code } = await cliWith({ stdinIsTTY: false, readStdin: async () => backup }, 'import');
    expect(code).toBe(0);
    expect((await json('list')).map((i) => i.name)).toEqual(['Apples']);
  });

  it('asks for a file when nothing is piped in', async () => {
    const { code, err } = await cli('import');
    expect(code).toBe(2);
    expect(err).toContain('groceries import < backup.json');
  });

  it('checks a backup without changing anything on --dry-run', async () => {
    await cli('add', 'Apples');
    const file = join(dir, 'b.json');
    await cli('export', file);
    await cli('add', 'Pears');

    const { out } = await cli('import', file, '--dry-run');
    expect(out).toBe('The backup is valid and would restore 1 list item, 10 categories, 0 recipes, 0 recurring items. Nothing was changed.');
    expect(await json('list')).toHaveLength(2);
  });

  it('refuses empty or broken input before touching anything', async () => {
    await cli('add', 'Apples');
    const empty = join(dir, 'empty.json');
    await writeFile(empty, '');
    expect((await cli('import', empty)).err).toContain('The backup is empty');

    const broken = join(dir, 'broken.json');
    await writeFile(broken, '{"format":');
    expect((await cli('import', broken)).err).toContain('not valid JSON');

    const wrong = join(dir, 'wrong.json');
    await writeFile(wrong, '{"items":[]}');
    const result = await cli('import', wrong);
    expect(result.code).toBe(1);
    expect(result.err).toContain('Not a Groceries backup');
    expect(await json('list')).toHaveLength(1);
  });
});

describe('server backups', () => {
  it('lists, makes and restores backups', async () => {
    expect((await cli('backups')).out).toBe(`No backups yet in ${backupDir}.`);

    await cli('add', 'milk');
    const made = await cli('backups', 'now');
    expect(made.code).toBe(0);
    expect(made.out).toMatch(/^Saved grocery-.*-manual\.db \(\d+ KB\)$/);

    await cli('add', 'cheese');
    const listed = await cli('backups');
    expect(listed.out).toContain('1 backup in');
    expect(listed.out).toContain('(manual)');

    const checked = await cli('backups', 'restore', 'latest', '--dry-run');
    expect(checked.out).toContain('would restore 1 list item');
    expect((await json('list')).map((i) => i.name)).toEqual(['milk', 'cheese']);

    const restored = await cli('backups', 'restore', 'latest');
    expect(restored.code).toBe(0);
    expect(restored.out).toMatch(/Restored 1 list item, 10 categories.* from grocery-.*-manual\.db/);
    expect(restored.out).toMatch(/saved as grocery-.*-before-restore\.db/);
    expect((await json('list')).map((i) => i.name)).toEqual(['milk']);

    const all = await json('backups');
    expect(all.backups.map((b) => b.label)).toEqual(['before-restore', 'manual']);
  });

  it('explains a missing backup and bad usage', async () => {
    const missing = await cli('backups', 'restore', 'latest');
    expect(missing.code).toBe(1);
    expect(missing.err).toContain('There are no backups yet');

    expect((await cli('backups', 'restore')).code).toBe(2);
    expect((await cli('backups', 'fly')).code).toBe(2);
  });
});

describe('parseIngredient', () => {
  const categories = [{ id: 4, name: 'Pantry' }, { id: 8, name: 'Dairy & Eggs' }];

  it('reads every form', () => {
    expect(parseIngredient('flour', categories)).toEqual({ name: 'flour', amount: null, category_id: null });
    expect(parseIngredient('flour=2 cups', categories)).toMatchObject({ amount: '2 cups', category_id: null });
    expect(parseIngredient('flour@pantry', categories)).toMatchObject({ amount: null, category_id: 4 });
    expect(parseIngredient(' milk = 1L @ dairy ', categories)).toEqual({ name: 'milk', amount: '1L', category_id: 8 });
  });
});

describe('resolveOne', () => {
  const records = [
    { id: 1, name: 'Milk', checked: 1 },
    { id: 2, name: 'milk', checked: 0 },
    { id: 3, name: 'Oat milk', checked: 0 },
  ];

  it('prefers exact names over substrings', () => {
    expect(() => resolveOne(records, 'milk', 'item')).toThrow('more than one item');
    expect(resolveOne(records, 'milk', 'item', (r) => !r.checked).id).toBe(2);
  });

  it('falls back to a unique substring match', () => {
    expect(resolveOne(records, 'oat', 'item').id).toBe(3);
  });
});

describe('recipe import', () => {
  const text = '2 tbsp olive oil\n3 garlic cloves, finely chopped\n1 x 400g can chickpeas\n2 eggs';

  it('shows what it read and saves nothing without --yes', async () => {
    const { code, out } = await cliWith({ stdinIsTTY: false, readStdin: async () => text }, 'recipe', 'import', '-', '--name', 'Test');
    expect(code).toBe(0);
    expect(out).toContain('Garlic  3 cloves  (finely chopped)');
    expect(out).toContain('Left out: Olive oil');
    expect(out).toContain('Nothing saved');
    expect(await json('recipes')).toEqual([]);
  });

  it('saves with --yes, with notes kept', async () => {
    const { code, out } = await cliWith({ stdinIsTTY: false, readStdin: async () => text }, 'recipe', 'import', '-', '--name', 'Chickpeas', '--yes');
    expect(code).toBe(0);
    expect(out).toContain('Saved recipe');
    const [recipe] = await json('recipes');
    const full = await json('recipe', 'show', String(recipe.id));
    expect(full.ingredients.map((i) => [i.name, i.amount, i.description])).toEqual([
      ['Garlic', '3 cloves', 'finely chopped'],
      ['Chickpeas', '1 × 400 g can', null],
      ['Eggs', '2', null],
    ]);
  });

  it('keeps staples when asked', async () => {
    await cliWith({ stdinIsTTY: false, readStdin: async () => text }, 'recipe', 'import', '-', '--name', 'X', '--yes', '--keep-staples');
    const [recipe] = await json('recipes');
    expect((await json('recipe', 'show', String(recipe.id))).ingredients.map((i) => i.name)).toContain('Olive oil');
  });

  it('needs a name before saving pasted text', async () => {
    const { code, err } = await cliWith({ stdinIsTTY: false, readStdin: async () => text }, 'recipe', 'import', '-', '--yes');
    expect(code).not.toBe(0);
    expect(err).toContain('--name');
  });

  it('explains a link it cannot use', async () => {
    const { code, err } = await cli('recipe', 'import', 'ftp://example.com/x');
    expect(code).not.toBe(0);
    expect(err).toContain("doesn't look like a web link");
  });
});
