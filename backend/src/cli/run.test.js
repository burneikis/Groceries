import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { captureEvents, createTestApp, destroyTestApp, silenceConsole } from '../test/helpers.js';
import { resolveOne, run } from './run.js';

let server;
let url;

beforeEach(async () => {
  silenceConsole();
  const app = createTestApp();
  server = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  url = `http://127.0.0.1:${server.address().port}`;
});

afterEach(async () => {
  await new Promise((resolve) => server.close(resolve));
  destroyTestApp();
  vi.restoreAllMocks();
});

/** Run the CLI against the test server and collect its output. */
async function cli(...argv) {
  const stdout = [];
  const stderr = [];
  const code = await run(argv, {
    out: (text) => stdout.push(text),
    err: (text) => stderr.push(text),
    env: { GROCERIES_URL: url },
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
