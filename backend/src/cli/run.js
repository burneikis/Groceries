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
  categories                          Categories in list order

Recipes
  recipes                             All recipes (* marks a regular)
  recipe show <recipe>                A recipe and its ingredients
  recipe new <name> [-i "flour=2 cups"]... [--regular]
  recipe to-list <recipe>             Add a recipe's ingredients to the list
  recipe off-list <recipe>            Remove a recipe's items from the list
  recipe regular <recipe> [on|off]    Mark or unmark a weekly regular

Dinner plan
  dinners suggest [--count N]         Suggested dinners from your regulars
  dinners plan <recipe>... [--recurring <item>]... [--skip <ingredient>]...
                                      Add the chosen dinners (and recurring items) to the list

Recurring items
  recurring                           All recurring items
  recurring add <name> [--amount A] [--note N] [--category C]
  recurring remove <item>

Items, recipes and categories can be named (case and plurals don't matter)
or given by id. A name that matches more than one thing is an error that
lists the ids to choose from.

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
  name: { type: 'string' },
  count: { type: 'string' },
  regular: { type: 'boolean' },
  ingredient: { type: 'string', short: 'i', multiple: true },
  recurring: { type: 'string', multiple: true },
  skip: { type: 'string', multiple: true },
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
  const [command, ...args] = positionals;

  if (opts.help || !command || command === 'help') {
    out(HELP);
    return 0;
  }

  const api = createClient(opts.url ?? env.GROCERIES_URL ?? 'http://localhost:3000', io.fetch);
  const print = (json, text) => out(opts.json ? JSON.stringify(json, null, 2) : text);

  try {
    await dispatch({ command, args, opts, api, print });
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

async function dispatch({ command, args, opts, api, print }) {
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

    case 'categories': {
      const categories = await api.get('/categories');
      return print(categories, categories.map((c) => `${String(c.id).padStart(4)}  ${c.name}`).join('\n'));
    }

    case 'recipes': {
      const recipes = await api.get('/recipes');
      const text = recipes.length
        ? recipes.map((r) => `${String(r.id).padStart(4)}  ${r.is_regular ? '*' : ' '} ${r.name}`).join('\n')
        : 'No recipes yet.';
      return print(recipes, text);
    }

    case 'recipe':
      return recipeCommand({ args, opts, api, print });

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

async function recipeCommand({ args, opts, api, print }) {
  const [sub, ...rest] = args;
  switch (sub) {
    case 'show': {
      needArgs(rest, 1, 'recipe show <recipe>');
      const recipe = await api.get(`/recipes/${(await findRecipe(api, rest[0])).id}`);
      return print(recipe, formatRecipe(recipe));
    }

    case 'new': {
      needArgs(rest, 1, 'recipe new <name> [-i "flour=2 cups"]... [--regular]');
      const ingredients = (opts.ingredient ?? []).map((spec, position) => {
        const [name, ...amount] = spec.split('=');
        if (!name.trim()) throw new UsageError(`Ingredient "${spec}" has no name`);
        return { name: name.trim(), amount: amount.join('=').trim() || null, position };
      });
      const recipe = await api.post('/recipes', { name: rest[0], ingredients, is_regular: Boolean(opts.regular) });
      return print(recipe, `Created recipe\n${formatRecipe(recipe)}`);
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
      throw new UsageError('Usage: groceries recipe <show|new|to-list|off-list|regular> ...');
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

    case 'remove': {
      needArgs(rest, 1, 'recurring remove <item>');
      const item = resolveOne(await api.get('/recurring'), rest[0], 'recurring item');
      await api.delete(`/recurring/${item.id}`);
      return print({ removed: item }, `Removed recurring item ${item.name}`);
    }

    default:
      throw new UsageError('Usage: groceries recurring [list|add|remove] ...');
  }
}
