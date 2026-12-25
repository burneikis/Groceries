import { readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { normalizeName } from '../utils/names.js';
import { createClient } from './client.js';

export const HELP = `groceries - use the Groceries app from the command line

Usage: groceries <command> [arguments] [options]

The list
  list [--all | --ticked]             Items still to buy, by category (--all adds ticked ones)
  add <item>... [--amount A] [--note N] [--category C]
                                      Add items; the category is picked automatically
                                      unless given. Items already on the list are skipped.
  tick <item>...                      Tick items off
  untick <item>...                    Put ticked items back on the list
  edit <item> [--name N] [--amount A] [--note N] [--category C]
  remove <item>...                    Delete items from the list
  clear                               Delete every ticked item

Categories (aisles)
  categories                          Categories in list order
  categories add <name>
  categories rename <category> <new name>
  categories move <category> <position>   1 = top of the list
  categories remove <category>        Items in it become uncategorised

Recipes
  recipes                             All recipes (* marks a regular)
  recipe show <recipe>                A recipe and its ingredients
  recipe new <name> [-i "flour=2 cups@pantry"]... [--regular]
  recipe edit <recipe> [--name N] [-i "flour=3 cups"]... [--remove-ingredient flour]...
                                      -i adds an ingredient or changes one with that name
  recipe delete <recipe>
  recipe to-list <recipe>             Add a recipe's ingredients to the list
  recipe off-list <recipe>            Remove a recipe's items from the list
  recipe regular <recipe> [on|off]    Mark or unmark a weekly regular
  recipe import <link | -> [--yes] [--name N] [--keep-staples] [--regular]
                                      Read a recipe from a web page (or ingredient text
                                      piped in with -) and show what would be saved;
                                      --yes saves it. Salt, pepper, oil and water are
                                      left out unless --keep-staples.

  An ingredient is "name", "name=amount", "name@category" or "name=amount@category".

Dinner plan
  dinners suggest [--count N]         Suggested dinners from your regulars
  dinners plan <recipe>... [--recurring <item>]... [--skip <ingredient>]...
                                      Add the chosen dinners (and recurring items) to the list

Recurring items
  recurring                           All recurring items
  recurring add <name> [--amount A] [--note N] [--category C]
  recurring edit <item> [--name N] [--amount A] [--note N] [--category C]
  recurring remove <item>

Backup and restore
  export [file]                       Save everything (list, categories, recipes,
                                      recurring items, history) as JSON; stdout if no file
  import [file] [--dry-run]           Replace everything with a backup (reads stdin if no
                                      file). Saves the current state to a temp file first.
                                      --dry-run only checks the backup.

  groceries export > before.json      # before changing things
  groceries import before.json        # put everything back
  cat before.json | groceries import

  backups                             Database backups the server keeps (newest first)
  backups now                         Make a backup now
  backups restore <name|latest> [--dry-run]
                                      Put a backup back while the app runs. The current
                                      database is saved as a "before-restore" backup first.

Items, recipes and categories can be named (case and plurals don't matter)
or given by id. A name that matches more than one thing is an error that
lists the ids to choose from. --aisle works anywhere --category does.

Options
  --json         Print the server's JSON instead of text
  --url <url>    Server address (default: $GROCERIES_URL or http://localhost:3000)
  -h, --help     Show this help
`;

const OPTIONS = {
  json: { type: 'boolean' },
  url: { type: 'string' },
  help: { type: 'boolean', short: 'h' },
  all: { type: 'boolean' },
  ticked: { type: 'boolean' },
  amount: { type: 'string' },
  note: { type: 'string' },
  category: { type: 'string' },
  aisle: { type: 'string' },
  'remove-ingredient': { type: 'string', multiple: true },
  'dry-run': { type: 'boolean' },
  name: { type: 'string' },
  count: { type: 'string' },
  regular: { type: 'boolean' },
  ingredient: { type: 'string', short: 'i', multiple: true },
  recurring: { type: 'string', multiple: true },
  skip: { type: 'string', multiple: true },
  yes: { type: 'boolean', short: 'y' },
  'keep-staples': { type: 'boolean' },
};

/** A mistake in how the CLI was called or what it was asked to find. */
class UsageError extends Error {}

const isId = (value) => /^\d+$/.test(String(value).trim());
const lower = (value) => String(value ?? '').trim().toLowerCase();

/**
 * Find exactly one record by id or by name.
 * Exact (normalised) name matches win; otherwise a unique substring match.
 * @param {object[]} records
 * @param {string} query
 * @param {string} kind - used in error messages, e.g. "item"
 * @param {(record: object) => boolean} [prefer] - narrows ambiguous matches
 */
export function resolveOne(records, query, kind, prefer) {
  if (isId(query)) {
    const found = records.find((r) => r.id === Number(query));
    if (!found) throw new UsageError(`No ${kind} with id ${query}`);
    return found;
  }

  const key = normalizeName(query);
  let matches = records.filter((r) => normalizeName(r.name) === key);
  if (matches.length === 0) {
    matches = records.filter((r) => lower(r.name).includes(lower(query)));
  }
  if (matches.length > 1 && prefer) {
    const preferred = matches.filter(prefer);
    if (preferred.length > 0) matches = preferred;
  }

  if (matches.length === 0) throw new UsageError(`No ${kind} matches "${query}"`);
  if (matches.length > 1) {
    const options = matches.map((r) => `${r.id} (${r.name})`).join(', ');
    throw new UsageError(`"${query}" matches more than one ${kind}: ${options}. Use the id.`);
  }
  return matches[0];
}

function itemLine(item) {
  const parts = [`  [${item.checked ? 'x' : ' '}] ${String(item.id).padStart(4)}  ${item.name}`];
  if (item.amount) parts.push(`  ${item.amount}`);
  const tags = [];
  if (item.description) tags.push(item.description);
  if (item.recipe_name) tags.push(`recipe: ${item.recipe_name}`);
  if (item.is_recurring) tags.push('recurring');
  if (tags.length) parts.push(`  (${tags.join('; ')})`);
  return parts.join('');
}

/** Items grouped under their category headings, in list order. */
function formatItems(items) {
  if (items.length === 0) return 'Nothing on the list.';
  const lines = [];
  let heading;
  for (const item of items) {
    const name = item.category_name ?? 'Uncategorised';
    if (name !== heading) {
      if (lines.length) lines.push('');
      lines.push(name);
      heading = name;
    }
    lines.push(itemLine(item));
  }
  return lines.join('\n');
}

function formatRecipe(recipe) {
  const lines = [`${recipe.name}${recipe.is_regular ? ' (regular)' : ''}  [id ${recipe.id}]`];
  for (const ing of recipe.ingredients ?? []) {
    const amount = ing.amount ? `  ${ing.amount}` : '';
    const category = ing.category_name ? `  (${ing.category_name})` : '';
    lines.push(`  ${String(ing.id).padStart(4)}  ${ing.name}${amount}${category}`);
  }
  return lines.join('\n');
}

/**
 * Run the CLI.
 * @param {string[]} argv - arguments after the program name
 * @param {object} [io]
 * @param {(text: string) => void} [io.out]
 * @param {(text: string) => void} [io.err]
 * @param {Record<string, string|undefined>} [io.env]
 * @param {typeof fetch} [io.fetch]
 * @param {() => Promise<string>} [io.readStdin] - for `import` with no file
 * @param {boolean} [io.stdinIsTTY]
 * @returns {Promise<number>} exit code
 */
export async function run(argv, io = {}) {
  const out = io.out ?? ((text) => process.stdout.write(`${text}\n`));
  const err = io.err ?? ((text) => process.stderr.write(`${text}\n`));
  const env = io.env ?? process.env;

  let parsed;
  try {
    parsed = parseArgs({ args: argv, options: OPTIONS, allowPositionals: true });
  } catch (error) {
    err(`${error.message}\nRun "groceries --help" for usage.`);
    return 2;
  }

  const { values: opts, positionals } = parsed;
  opts.category ??= opts.aisle;
  const [command, ...args] = positionals;

  if (opts.help || !command || command === 'help') {
    out(HELP);
    return 0;
  }

  const api = createClient(opts.url ?? env.GROCERIES_URL ?? 'http://localhost:3000', io.fetch);
  const print = (json, text) => out(opts.json ? JSON.stringify(json, null, 2) : text);

  try {
    await dispatch({ command, args, opts, api, print, io, out, err });
    return 0;
  } catch (error) {
    err(`groceries: ${error.message}`);
    return error instanceof UsageError ? 2 : 1;
  }
}

async function categoryIdFor(api, query) {
  if (query === undefined) return undefined;
  const categories = await api.get('/categories');
  return resolveOne(categories, query, 'category').id;
}

function needArgs(args, count, usage) {
  if (args.length < count) throw new UsageError(`Usage: groceries ${usage}`);
}

async function dispatch({ command, args, opts, api, print, io, out, err }) {
  switch (command) {
    case 'list': {
      const items = await api.get('/items');
      const shown = opts.all ? items : items.filter((i) => Boolean(i.checked) === Boolean(opts.ticked));
      return print(shown, formatItems(shown));
    }

    case 'add': {
      needArgs(args, 1, 'add <item>... [--amount A] [--note N] [--category C]');
      if (args.length > 1 && (opts.amount || opts.note)) {
        throw new UsageError('--amount and --note work with one item at a time');
      }
      const category_id = await categoryIdFor(api, opts.category);
      const onList = (await api.get('/items')).filter((i) => !i.checked);
      const added = [];
      const skipped = [];
      for (const name of args) {
        const existing = onList.find((i) => normalizeName(i.name) === normalizeName(name));
        if (existing) {
          skipped.push(existing);
          continue;
        }
        const item = await api.post('/items', { name, amount: opts.amount, description: opts.note, category_id });
        onList.push(item);
        added.push(item);
      }
      const lines = [
        ...added.map((i) => `Added ${i.name} (${i.category_name ?? 'Uncategorised'}) [id ${i.id}]`),
        ...skipped.map((i) => `Already on the list: ${i.name} [id ${i.id}]`),
      ];
      return print({ added, skipped }, lines.join('\n'));
    }

    case 'tick':
    case 'untick': {
      needArgs(args, 1, `${command} <item>...`);
      const checked = command === 'tick';
      const items = await api.get('/items');
      const targets = args.map((q) => resolveOne(items, q, 'item', (i) => Boolean(i.checked) !== checked));
      const updated = [];
      for (const item of targets) {
        updated.push(await api.patch(`/items/${item.id}/check`, { checked }));
      }
      const verb = checked ? 'Ticked' : 'Unticked';
      return print(updated, updated.map((i) => `${verb} ${i.name}`).join('\n'));
    }

    case 'edit': {
      needArgs(args, 1, 'edit <item> [--name N] [--amount A] [--note N] [--category C]');
      const item = resolveOne(await api.get('/items'), args[0], 'item');
      const category_id = await categoryIdFor(api, opts.category);
      const updated = await api.put(`/items/${item.id}`, {
        name: opts.name ?? item.name,
        amount: opts.amount ?? item.amount,
        description: opts.note ?? item.description,
        category_id: category_id ?? item.category_id,
      });
      return print(updated, `Updated ${updated.name}\n${itemLine(updated)}`);
    }

    case 'remove': {
      needArgs(args, 1, 'remove <item>...');
      const items = await api.get('/items');
      const targets = args.map((q) => resolveOne(items, q, 'item'));
      for (const item of targets) await api.delete(`/items/${item.id}`);
      return print({ removed: targets }, targets.map((i) => `Removed ${i.name}`).join('\n'));
    }

    case 'clear': {
      // Send the ids we saw, so an item someone ticks a moment later stays.
      const ids = (await api.get('/items')).filter((i) => i.checked).map((i) => i.id);
      const result = await api.delete('/items/checked', { ids });
      return print(result, `Removed ${result.deletedCount} ticked item${result.deletedCount === 1 ? '' : 's'}`);
    }

    case 'categories':
    case 'aisles':
      return categoriesCommand({ args, api, print });

    case 'export':
      return exportCommand({ args, api, out });

    case 'import':
      return importCommand({ args, opts, api, print, io, err });

    case 'backups':
    case 'backup':
      return backupsCommand({ args, opts, api, print });

    case 'recipes': {
      const recipes = await api.get('/recipes');
      const text = recipes.length
        ? recipes.map((r) => `${String(r.id).padStart(4)}  ${r.is_regular ? '*' : ' '} ${r.name}`).join('\n')
        : 'No recipes yet.';
      return print(recipes, text);
    }

    case 'recipe':
      return recipeCommand({ args, opts, api, print, io });

    case 'dinners':
      return dinnersCommand({ args, opts, api, print });

    case 'recurring':
      return recurringCommand({ args, opts, api, print });

    default:
      throw new UsageError(`Unknown command "${command}". Run "groceries --help" for usage.`);
  }
}

async function findRecipe(api, query) {
  return resolveOne(await api.get('/recipes'), query, 'recipe');
}

function formatPreview(preview, categories) {
  const { draft } = preview;
  const aisle = (id) => categories.find((c) => c.id === id)?.name ?? 'idk';
  const lines = [`${draft.name || '(no name)'}${draft.servings ? `  serves ${draft.servings}` : ''}`];
  if (draft.source_url) lines.push(`  from ${draft.source_url}`);
  for (const ing of draft.ingredients) {
    const amount = ing.amount ? `  ${ing.amount}` : '';
    const note = ing.description ? `  (${ing.description})` : '';
    const guess = ing.aisle_source === 'guess' ? '?' : '';
    lines.push(`  ${ing.unsure ? '!' : ' '} ${ing.name}${amount}${note}  [${aisle(ing.category_id)}${guess}]`);
  }
  if (draft.left_out.length) lines.push(`  Left out: ${draft.left_out.map((i) => i.name).join(', ')}`);
  if (preview.choices?.length) lines.push(`  This page has ${preview.choices.length} recipes; the first was read.`);
  if (preview.duplicate) lines.push(`  Already imported as "${preview.duplicate.name}" [id ${preview.duplicate.id}]`);
  else if (preview.same_name) lines.push(`  You already have a recipe called "${preview.same_name.name}" [id ${preview.same_name.id}]`);
  return lines.join('\n');
}

async function importRecipe({ rest, opts, api, print, io }) {
  needArgs(rest, 1, 'recipe import <link | -> [--yes]');
  let body;
  if (rest[0] === '-') {
    const isTTY = io.stdinIsTTY ?? process.stdin.isTTY;
    if (isTTY) throw new UsageError('Pipe the ingredient list in: pbpaste | groceries recipe import -');
    body = { text: await (io.readStdin ?? readAllStdin)(), name: opts.name ?? '' };
  } else {
    body = { url: rest[0] };
  }
  const [preview, categories] = await Promise.all([api.post('/recipes/import/preview', body), api.get('/categories')]);
  const draft = { ...preview.draft };
  if (opts.name) draft.name = opts.name;
  if (opts['keep-staples']) draft.ingredients = [...draft.ingredients, ...draft.left_out];

  const text = formatPreview({ ...preview, draft: { ...draft, left_out: opts['keep-staples'] ? [] : draft.left_out } }, categories);
  if (!opts.yes) return print(preview, `${text}\n\nNothing saved. Run again with --yes to save it.`);
  if (!draft.name?.trim()) throw new UsageError('This recipe has no name; give one with --name');

  const recipe = await api.post('/recipes', {
    name: draft.name,
    source_url: draft.source_url,
    servings: draft.servings,
    is_regular: Boolean(opts.regular),
    ingredients: draft.ingredients.map(({ name, amount, description, category_id }, position) => ({
      name, amount, description, category_id, position,
    })),
  });
  return print(recipe, `Saved recipe\n${formatRecipe(recipe)}`);
}

async function recipeCommand({ args, opts, api, print, io }) {
  const [sub, ...rest] = args;
  switch (sub) {
    case 'import':
      return importRecipe({ rest, opts, api, print, io });

    case 'show': {
      needArgs(rest, 1, 'recipe show <recipe>');
      const recipe = await api.get(`/recipes/${(await findRecipe(api, rest[0])).id}`);
      return print(recipe, formatRecipe(recipe));
    }

    case 'new': {
      needArgs(rest, 1, 'recipe new <name> [-i "flour=2 cups@pantry"]... [--regular]');
      const categories = opts.ingredient?.length ? await api.get('/categories') : [];
      const ingredients = (opts.ingredient ?? []).map((spec, position) => ({
        ...parseIngredient(spec, categories),
        position,
      }));
      const recipe = await api.post('/recipes', { name: rest[0], ingredients, is_regular: Boolean(opts.regular) });
      return print(recipe, `Created recipe\n${formatRecipe(recipe)}`);
    }

    case 'edit': {
      needArgs(rest, 1, 'recipe edit <recipe> [--name N] [-i "flour=3 cups"]... [--remove-ingredient flour]...');
      const recipe = await api.get(`/recipes/${(await findRecipe(api, rest[0])).id}`);
      const categories = opts.ingredient?.length ? await api.get('/categories') : [];
      const ingredients = recipe.ingredients.map(({ name, description, amount, category_id }) => (
        { name, description, amount, category_id }
      ));

      for (const query of opts['remove-ingredient'] ?? []) {
        const index = ingredients.findIndex((i) => normalizeName(i.name) === normalizeName(query));
        if (index === -1) throw new UsageError(`${recipe.name} has no ingredient "${query}"`);
        ingredients.splice(index, 1);
      }

      for (const spec of opts.ingredient ?? []) {
        const change = parseIngredient(spec, categories);
        const existing = ingredients.find((i) => normalizeName(i.name) === normalizeName(change.name));
        if (!existing) {
          ingredients.push(change);
          continue;
        }
        // Only what the spec spells out changes; "flour=3 cups" keeps flour's category.
        existing.name = change.name;
        if (spec.includes('=')) existing.amount = change.amount;
        if (spec.includes('@')) existing.category_id = change.category_id;
      }

      const updated = await api.put(`/recipes/${recipe.id}`, {
        name: opts.name ?? recipe.name,
        ingredients: ingredients.map((ing, position) => ({ ...ing, position })),
      });
      return print(updated, `Updated recipe\n${formatRecipe(updated)}`);
    }

    case 'delete': {
      needArgs(rest, 1, 'recipe delete <recipe>');
      const recipe = await findRecipe(api, rest[0]);
      await api.delete(`/recipes/${recipe.id}`);
      return print({ deleted: recipe }, `Deleted recipe ${recipe.name}`);
    }

    case 'to-list': {
      needArgs(rest, 1, 'recipe to-list <recipe>');
      const recipe = await findRecipe(api, rest[0]);
      const result = await api.post(`/recipes/${recipe.id}/add-to-list`);
      return print(result, `Added ${result.itemsAdded} item${result.itemsAdded === 1 ? '' : 's'} from ${recipe.name}`);
    }

    case 'off-list': {
      needArgs(rest, 1, 'recipe off-list <recipe>');
      const recipe = await findRecipe(api, rest[0]);
      const result = await api.delete(`/recipes/${recipe.id}/remove-from-list`);
      return print(result, `Removed ${result.itemsRemoved} item${result.itemsRemoved === 1 ? '' : 's'} from ${recipe.name}`);
    }

    case 'regular': {
      needArgs(rest, 1, 'recipe regular <recipe> [on|off]');
      const state = lower(rest[1] ?? 'on');
      if (!['on', 'off'].includes(state)) throw new UsageError('Use "on" or "off"');
      const recipe = await findRecipe(api, rest[0]);
      const updated = await api.patch(`/recipes/${recipe.id}/regular`, { is_regular: state === 'on' });
      return print(updated, `${updated.name} is ${state === 'on' ? 'now' : 'no longer'} a regular`);
    }

    default:
      throw new UsageError('Usage: groceries recipe <show|new|edit|delete|to-list|off-list|regular> ...');
  }
}

async function dinnersCommand({ args, opts, api, print }) {
  const [sub, ...rest] = args;
  switch (sub) {
    case 'suggest': {
      const count = opts.count ?? '4';
      const result = await api.get(`/mealplan/suggestions?count=${encodeURIComponent(count)}`);
      const text = result.suggestions.length
        ? result.suggestions.map((r) => `${String(r.id).padStart(4)}  ${r.name}`).join('\n')
        : 'No regular recipes to suggest. Mark some with "groceries recipe regular <recipe>".';
      return print(result, text);
    }

    case 'plan': {
      needArgs(rest, 1, 'dinners plan <recipe>... [--recurring <item>]... [--skip <ingredient>]...');
      const recipes = await api.get('/recipes');
      const chosen = rest.map((q) => resolveOne(recipes, q, 'recipe'));
      const full = await Promise.all(chosen.map((r) => api.get(`/recipes/${r.id}`)));
      const ingredients = full.flatMap((r) => r.ingredients ?? []);

      const excludedIngredientIds = [];
      for (const query of opts.skip ?? []) {
        const matches = ingredients.filter((i) => normalizeName(i.name) === normalizeName(query));
        if (matches.length === 0) throw new UsageError(`No chosen recipe uses "${query}"`);
        excludedIngredientIds.push(...matches.map((i) => i.id));
      }

      const recurring = opts.recurring?.length ? await api.get('/recurring') : [];
      const recurringItemIds = (opts.recurring ?? []).map((q) => resolveOne(recurring, q, 'recurring item').id);

      const result = await api.post('/mealplan/confirm', {
        recipeIds: chosen.map((r) => r.id),
        excludedIngredientIds,
        recurringItemIds,
      });
      return print(result, `Planned ${chosen.map((r) => r.name).join(', ')}; added ${result.itemsAdded} items to the list`);
    }

    default:
      throw new UsageError('Usage: groceries dinners <suggest|plan> ...');
  }
}

async function recurringCommand({ args, opts, api, print }) {
  const [sub, ...rest] = args;
  switch (sub) {
    case undefined:
    case 'list': {
      const items = await api.get('/recurring');
      const text = items.length
        ? items.map((i) => `${String(i.id).padStart(4)}  ${i.name}${i.amount ? `  ${i.amount}` : ''}  (${i.category_name ?? 'Uncategorised'})`).join('\n')
        : 'No recurring items.';
      return print(items, text);
    }

    case 'add': {
      needArgs(rest, 1, 'recurring add <name> [--amount A] [--note N] [--category C]');
      const category_id = await categoryIdFor(api, opts.category);
      const created = await api.post('/recurring', {
        name: rest[0],
        amount: opts.amount,
        description: opts.note,
        category_id,
      });
      return print(created, `Added recurring item ${created.name} (${created.category_name ?? 'Uncategorised'})`);
    }

    case 'edit': {
      needArgs(rest, 1, 'recurring edit <item> [--name N] [--amount A] [--note N] [--category C]');
      const item = resolveOne(await api.get('/recurring'), rest[0], 'recurring item');
      const category_id = await categoryIdFor(api, opts.category);
      const updated = await api.put(`/recurring/${item.id}`, {
        name: opts.name ?? item.name,
        amount: opts.amount ?? item.amount,
        description: opts.note ?? item.description,
        category_id: category_id ?? item.category_id,
      });
      return print(updated, `Updated recurring item ${updated.name}${updated.amount ? `  ${updated.amount}` : ''}  (${updated.category_name ?? 'Uncategorised'})`);
    }

    case 'remove': {
      needArgs(rest, 1, 'recurring remove <item>');
      const item = resolveOne(await api.get('/recurring'), rest[0], 'recurring item');
      await api.delete(`/recurring/${item.id}`);
      return print({ removed: item }, `Removed recurring item ${item.name}`);
    }

    default:
      throw new UsageError('Usage: groceries recurring [list|add|edit|remove] ...');
  }
}

/**
 * Parse "name", "name=amount", "name@category" or "name=amount@category".
 * @param {string} spec
 * @param {object[]} categories - for resolving the category part
 */
export function parseIngredient(spec, categories) {
  let rest = spec;
  let category_id;
  const at = rest.lastIndexOf('@');
  if (at !== -1) {
    category_id = resolveOne(categories, rest.slice(at + 1).trim(), 'category').id;
    rest = rest.slice(0, at);
  }
  const [name, ...amount] = rest.split('=');
  if (!name.trim()) throw new UsageError(`Ingredient "${spec}" has no name`);
  return { name: name.trim(), amount: amount.join('=').trim() || null, category_id: category_id ?? null };
}

async function categoriesCommand({ args, api, print }) {
  const [sub, ...rest] = args;
  const list = (categories) => categories.map((c, i) => `${String(i + 1).padStart(3)}.  ${c.name}  [id ${c.id}]`).join('\n');

  switch (sub) {
    case undefined:
    case 'list': {
      const categories = await api.get('/categories');
      return print(categories, list(categories));
    }

    case 'add': {
      needArgs(rest, 1, 'categories add <name>');
      const created = await api.post('/categories', { name: rest[0] });
      return print(created, `Added category ${created.name} at the end of the list`);
    }

    case 'rename': {
      needArgs(rest, 2, 'categories rename <category> <new name>');
      const category = resolveOne(await api.get('/categories'), rest[0], 'category');
      const updated = await api.put(`/categories/${category.id}`, { name: rest[1] });
      return print(updated, `Renamed ${category.name} to ${updated.name}`);
    }

    case 'move': {
      needArgs(rest, 2, 'categories move <category> <position>');
      const categories = await api.get('/categories');
      const category = resolveOne(categories, rest[0], 'category');
      const position = Number(rest[1]);
      if (!Number.isInteger(position) || position < 1 || position > categories.length) {
        throw new UsageError(`Position must be a whole number from 1 to ${categories.length}`);
      }
      const order = categories.filter((c) => c.id !== category.id);
      order.splice(position - 1, 0, category);
      const updated = await api.put('/categories/reorder', {
        categories: order.map((c, index) => ({ id: c.id, sort_order: index + 1 })),
      });
      return print(updated, list(updated));
    }

    case 'remove': {
      needArgs(rest, 1, 'categories remove <category>');
      const category = resolveOne(await api.get('/categories'), rest[0], 'category');
      await api.delete(`/categories/${category.id}`);
      return print({ removed: category }, `Removed category ${category.name}; its items are now uncategorised`);
    }

    default:
      throw new UsageError('Usage: groceries categories [list|add|rename|move|remove] ...');
  }
}

async function exportCommand({ args, api, out }) {
  const backup = await api.get('/state');
  const text = JSON.stringify(backup, null, 2);
  if (!args[0] || args[0] === '-') {
    // The backup itself is the output, with or without --json.
    return out(text);
  }
  await writeFile(args[0], `${text}\n`);
  return out(`Saved a backup of ${describeCounts(countRows(backup))} to ${args[0]}`);
}

const countRows = (backup) => Object.fromEntries(
  Object.entries(backup.tables).map(([table, rows]) => [table, rows.length])
);

async function readBackup(file, io) {
  let text;
  if (file && file !== '-') {
    text = await readFile(file, 'utf8');
  } else {
    const isTTY = io.stdinIsTTY ?? process.stdin.isTTY;
    if (isTTY) throw new UsageError('Give a backup file, or pipe one in: groceries import < backup.json');
    text = await (io.readStdin ?? readAllStdin)();
  }
  if (!text.trim()) throw new UsageError('The backup is empty');
  try {
    return JSON.parse(text);
  } catch (error) {
    throw new UsageError(`The backup is not valid JSON: ${error.message}`);
  }
}

async function readAllStdin() {
  const chunks = [];
  for await (const chunk of process.stdin) chunks.push(chunk);
  return Buffer.concat(chunks).toString('utf8');
}

async function importCommand({ args, opts, api, print, io, err }) {
  const backup = await readBackup(args[0], io);
  const dryRun = Boolean(opts['dry-run']);

  if (dryRun) {
    const result = await api.put('/state?dry_run=true', backup);
    return print(result, `The backup is valid and would restore ${describeCounts(result.counts)}. Nothing was changed.`);
  }

  // Keep what is there now, so a wrong import can be undone too.
  const current = await api.get('/state');
  const safety = join(io.tmpDir ?? tmpdir(), `groceries-before-import-${current.exported_at.replace(/[:.]/g, '-')}.json`);
  await writeFile(safety, `${JSON.stringify(current, null, 2)}\n`);

  const result = await api.put('/state', backup);
  if (!opts.json) err(`Saved the previous state to ${safety}`);
  return print({ ...result, previousStateFile: safety }, `Restored ${describeCounts(result.counts)}`);
}

function formatSize(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

async function backupsCommand({ args, opts, api, print }) {
  const [sub, ...rest] = args;
  switch (sub) {
    case undefined:
    case 'list': {
      const result = await api.get('/backups');
      const lines = result.backups.map((b) =>
        `  ${b.name}  ${formatSize(b.size).padStart(7)}${b.label ? `  (${b.label})` : ''}`);
      const text = lines.length
        ? [`${result.backups.length} backup${result.backups.length === 1 ? '' : 's'} in ${result.dir} (keeping ${result.keep}):`, ...lines].join('\n')
        : `No backups yet in ${result.dir}.`;
      return print(result, text);
    }

    case 'now': {
      const backup = await api.post('/backups');
      return print(backup, `Saved ${backup.name} (${formatSize(backup.size)})`);
    }

    case 'restore': {
      if (!rest[0]) throw new UsageError('Usage: groceries backups restore <name|latest> [--dry-run]');
      const name = encodeURIComponent(rest[0]);
      if (opts['dry-run']) {
        const result = await api.post(`/backups/${name}/restore?dry_run=true`);
        return print(result, `${result.from} is valid and would restore ${describeCounts(result.counts)}. Nothing was changed.`);
      }
      const result = await api.post(`/backups/${name}/restore`);
      return print(result, `Restored ${describeCounts(result.counts)} from ${result.from}.\nThe database as it was is saved as ${result.savedCurrentAs}.`);
    }

    default:
      throw new UsageError('Usage: groceries backups [list|now|restore <name|latest>]');
  }
}

function describeCounts(counts) {
  const parts = [
    [counts.items, 'list item'],
    [counts.categories, 'category'],
    [counts.recipes, 'recipe'],
    [counts.recurring_items, 'recurring item'],
  ];
  return parts
    .map(([n, word]) => `${n} ${word === 'category' && n !== 1 ? 'categories' : `${word}${n === 1 ? '' : 's'}`}`)
    .join(', ');
}
