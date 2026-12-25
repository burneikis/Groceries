import { normalizeName } from '../../utils/names.js';
import { importError } from './errors.js';
import { extractRecipes, pageTitle, parseYield } from './extractRecipe.js';
import { fetchPage, parseLink } from './fetchPage.js';
import { matchAisles } from './matchAisle.js';
import { isStaple, linesFromText, parseIngredient } from './parseIngredient.js';

export { ImportError, IMPORT_MESSAGES } from './errors.js';

/** Most lines an import takes. */
export const MAX_LINES = 100;

/** Query parameters that only track where a click came from. */
const TRACKING = /^(utm_\w+|fbclid|gclid|mc_cid|mc_eid|ref|ref_src|igshid|si)$/i;

/**
 * The link as it will be stored: no tracking parameters and no #part.
 * @param {string} link
 * @returns {string|null}
 */
export function cleanUrl(link) {
  let url;
  try {
    url = new URL(String(link ?? '').trim());
  } catch {
    return null;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
  url.hash = '';
  for (const key of [...url.searchParams.keys()]) {
    if (TRACKING.test(key)) url.searchParams.delete(key);
  }
  return url.href.replace(/\?$/, '');
}

/**
 * What identifies a page, for spotting a recipe imported before: http and
 * https, www or not, a trailing slash and parameter order don't matter.
 * @param {string} link
 * @returns {string|null}
 */
export function pageKey(link) {
  const clean = cleanUrl(link);
  if (!clean) return null;
  const url = new URL(clean);
  url.searchParams.sort();
  const path = url.pathname.replace(/\/+$/, '') || '/';
  return `${url.hostname.toLowerCase().replace(/^www\./, '')}${path}${url.search}`;
}

/**
 * Join two amounts for the same ingredient: "50 g" + "2 tbsp" → "50 g + 2 tbsp".
 */
const joinText = (a, b, sep) => [a, b].filter(Boolean).filter((v, i, all) => all.indexOf(v) === i).join(sep);

/**
 * Parse ingredient lines into draft rows: drop group headers, merge the same
 * ingredient listed twice, set staples aside and guess aisles.
 * @param {import('better-sqlite3').Database} db
 * @param {string[]} lines
 */
export function draftIngredients(db, lines) {
  const rows = [];
  const byKey = new Map();
  for (const line of lines.slice(0, MAX_LINES)) {
    const parsed = parseIngredient(line);
    if (parsed.header || !parsed.name) {
      if (!parsed.header && parsed.raw) rows.push({ ...parsed, name: parsed.raw, unsure: true });
      continue;
    }
    const key = normalizeName(parsed.name);
    const existing = byKey.get(key);
    if (existing) {
      existing.amount = joinText(existing.amount, parsed.amount, ' + ');
      existing.description = joinText(existing.description, parsed.description, '; ');
      existing.raw = `${existing.raw}\n${parsed.raw}`;
      existing.unsure = existing.unsure || parsed.unsure;
      continue;
    }
    byKey.set(key, parsed);
    rows.push(parsed);
  }

  const aisles = matchAisles(db, rows.map((row) => row.name));
  const ingredients = [];
  const leftOut = [];
  rows.forEach((row, index) => {
    const out = {
      raw: row.raw,
      name: row.name,
      amount: row.amount,
      description: row.description,
      unsure: row.unsure,
      category_id: aisles[index].category_id,
      aisle_source: aisles[index].aisle_source,
    };
    (isStaple(row.name) ? leftOut : ingredients).push(out);
  });
  return { ingredients, left_out: leftOut };
}

/**
 * Recipes already saved from this link, and ones with the same name.
 * @param {import('better-sqlite3').Database} db
 */
function findDuplicates(db, sourceUrl, name) {
  const key = sourceUrl ? pageKey(sourceUrl) : null;
  const byUrl = key
    ? db.prepare('SELECT id, name, created_at, source_url FROM recipes WHERE source_url IS NOT NULL ORDER BY id')
      .all()
      .find((recipe) => pageKey(recipe.source_url) === key)
    : null;
  const byName = !byUrl && name
    ? db.prepare('SELECT id, name, created_at FROM recipes WHERE LOWER(name) = LOWER(?) ORDER BY id LIMIT 1').get(name.trim())
    : null;
  const duplicate = byUrl ? { id: byUrl.id, name: byUrl.name, created_at: byUrl.created_at } : null;
  return { duplicate, same_name: byName ?? null };
}

/**
 * Build a draft from recipes found on a page (or sent by the Shortcut).
 * @param {import('better-sqlite3').Database} db
 * @param {object} page
 * @param {string} page.url
 * @param {import('./extractRecipe.js').PageRecipe[]} page.recipes
 * @param {string} [page.title]
 * @param {number} [page.choice] - which recipe on a page with several
 */
export function draftFromPage(db, { url, recipes, title = '', choice = 0 }) {
  const usable = recipes.filter((r) => r.ingredients.length > 0);
  if (usable.length === 0) throw importError('no_recipe');
  const recipe = usable[Math.min(Math.max(0, Number(choice) || 0), usable.length - 1)];
  const sourceUrl = cleanUrl(url);
  const name = (recipe.name || title || '').slice(0, 120);
  const { ingredients, left_out } = draftIngredients(db, recipe.ingredients);
  if (ingredients.length + left_out.length === 0) throw importError('no_recipe');

  return {
    draft: {
      name,
      source_url: sourceUrl,
      servings: recipe.servings ?? null,
      yield_text: recipe.yieldText ?? null,
      ingredients,
      left_out,
    },
    choices: usable.length > 1 ? usable.map((r, i) => ({ index: i, name: r.name || `Recipe ${i + 1}` })) : [],
    ...findDuplicates(db, sourceUrl, name),
  };
}

/**
 * Fetch a page and draft the recipe on it.
 * @param {import('better-sqlite3').Database} db
 * @param {string} link
 * @param {object} [options] - passed to fetchPage, plus `choice`
 */
export async function previewFromUrl(db, link, { choice, ...fetchOptions } = {}) {
  parseLink(link);
  const { url, html } = await fetchPage(link, fetchOptions);
  const title = pageTitle(html);
  const recipes = extractRecipes(html);
  try {
    return draftFromPage(db, { url: link || url, recipes, title, choice });
  } catch (error) {
    if (error?.code === 'no_recipe') error.title = title;
    throw error;
  }
}

/**
 * Draft a recipe from pasted ingredient text.
 * @param {import('better-sqlite3').Database} db
 * @param {string} text
 * @param {object} [extra]
 * @param {string} [extra.name]
 * @param {string} [extra.url] - the page the text was copied from, if known
 */
export function previewFromText(db, text, { name = '', url = '' } = {}) {
  const lines = linesFromText(text);
  if (lines.length === 0) throw importError('empty');
  const { ingredients, left_out } = draftIngredients(db, lines);
  if (ingredients.length + left_out.length === 0) throw importError('empty');
  const sourceUrl = url ? cleanUrl(url) : null;
  return {
    draft: {
      name: String(name).trim().slice(0, 120),
      source_url: sourceUrl,
      servings: null,
      yield_text: null,
      ingredients,
      left_out,
    },
    choices: [],
    ...findDuplicates(db, sourceUrl, name),
  };
}

export { parseYield };
