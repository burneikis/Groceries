import { decodeEntities, htmlToText } from './text.js';

/**
 * @typedef {object} PageRecipe
 * @property {string} name
 * @property {string[]} ingredients - one line per ingredient, as published
 * @property {string|null} yieldText - e.g. "4 servings"
 * @property {number|null} servings
 */

const hasType = (node, type) => {
  const t = node?.['@type'];
  return Array.isArray(t) ? t.some((x) => String(x).toLowerCase() === type) : String(t ?? '').toLowerCase() === type;
};

/** Plain text from a JSON-LD value that may be a string, number, object or list. */
const textOf = (value) => {
  if (value == null) return '';
  if (Array.isArray(value)) return textOf(value[0]);
  if (typeof value === 'object') return textOf(value.name ?? value.text ?? value['@value'] ?? '');
  return htmlToText(String(value));
};

/**
 * Read a recipeYield value: "4", 4, "Serves 4-6", ["4", "4 servings"], "Makes 12 cookies".
 * @param {unknown} value
 * @returns {{servings: number|null, yieldText: string|null}}
 */
export function parseYield(value) {
  const list = (Array.isArray(value) ? value : [value]).map((v) => textOf(v)).filter(Boolean);
  if (list.length === 0) return { servings: null, yieldText: null };
  const wordy = list.find((v) => /[a-z]/i.test(v)) ?? list[0];
  for (const candidate of list) {
    const match = candidate.match(/\d+/);
    if (match) {
      const servings = Number(match[0]);
      if (servings > 0 && servings <= 200) return { servings, yieldText: wordy };
    }
  }
  return { servings: null, yieldText: wordy };
}

/** Walk a parsed JSON-LD document and collect every Recipe node. */
function collectRecipes(node, found, depth = 0) {
  if (!node || typeof node !== 'object' || depth > 8) return;
  if (Array.isArray(node)) {
    node.forEach((child) => collectRecipes(child, found, depth + 1));
    return;
  }
  if (hasType(node, 'recipe')) found.push(node);
  for (const key of ['@graph', 'mainEntity', 'mainEntityOfPage', 'itemListElement', 'item', 'hasPart']) {
    if (node[key] && typeof node[key] === 'object') collectRecipes(node[key], found, depth + 1);
  }
}

/**
 * Parse a JSON-LD block, tolerating the stray control characters and
 * trailing commas some sites publish.
 * @param {string} raw
 * @returns {unknown|null}
 */
function parseJsonLd(raw) {
  const text = raw.trim().replace(/^<!--|-->$/g, '').replace(/^\s*\/\/<!\[CDATA\[|\/\/\]\]>\s*$/g, '');
  try {
    return JSON.parse(text);
  } catch {
    try {
      return JSON.parse(text.replace(/[\u0000-\u001f]+/g, ' ').replace(/,\s*([\]}])/g, '$1'));
    } catch {
      return null;
    }
  }
}

/** Ingredient lines from a Recipe node. */
function ingredientLines(recipe) {
  const raw = recipe.recipeIngredient ?? recipe.ingredients ?? [];
  const list = Array.isArray(raw) ? raw : typeof raw === 'string' ? raw.split(/\n+/) : [];
  return list.map((line) => textOf(line)).filter(Boolean);
}

/**
 * Recipes from schema.org JSON-LD script blocks.
 * @param {string} html
 * @returns {PageRecipe[]}
 */
export function recipesFromJsonLd(html) {
  const found = [];
  const blocks = String(html).matchAll(/<script\b[^>]*type\s*=\s*["']?application\/ld\+json["']?[^>]*>([\s\S]*?)<\/script>/gi);
  for (const [, body] of blocks) {
    const doc = parseJsonLd(body);
    if (doc) collectRecipes(doc, found);
  }
  return found.map((node) => ({
    name: textOf(node.name ?? node.headline),
    ingredients: ingredientLines(node),
    ...parseYield(node.recipeYield ?? node.yield),
  }));
}

/**
 * Recipe from microdata (`itemprop="recipeIngredient"` or the older `ingredients`).
 * @param {string} html
 * @returns {PageRecipe[]}
 */
export function recipesFromMicrodata(html) {
  const source = String(html);
  const ingredients = [];
  const re = /<(\w+)\b[^>]*\bitemprop\s*=\s*["'](?:recipeIngredient|ingredients)["'][^>]*>([\s\S]*?)<\/\1>/gi;
  for (const [, , inner] of source.matchAll(re)) {
    const text = htmlToText(inner);
    if (text) ingredients.push(text);
  }
  const metaRe = /<meta\b[^>]*\bitemprop\s*=\s*["'](?:recipeIngredient|ingredients)["'][^>]*\bcontent\s*=\s*["']([^"']*)["'][^>]*>/gi;
  for (const [, content] of source.matchAll(metaRe)) {
    const text = htmlToText(content);
    if (text) ingredients.push(text);
  }
  if (ingredients.length === 0) return [];

  const name = source.match(/<(\w+)\b[^>]*\bitemprop\s*=\s*["']name["'][^>]*>([\s\S]*?)<\/\1>/i);
  const yieldMatch = source.match(/<(\w+)\b[^>]*\bitemprop\s*=\s*["']recipeYield["'][^>]*>([\s\S]*?)<\/\1>/i)
    ?? source.match(/<meta\b[^>]*\bitemprop\s*=\s*["']recipeYield["'][^>]*\bcontent\s*=\s*["']([^"']*)["']/i);
  const yieldValue = yieldMatch ? (yieldMatch[2] ?? yieldMatch[1]) : null;
  return [{
    name: name ? htmlToText(name[2]) : '',
    ingredients,
    ...parseYield(yieldValue ? htmlToText(yieldValue) : null),
  }];
}

/**
 * The page's own title, for naming a recipe the page didn't mark up.
 * @param {string} html
 * @returns {string}
 */
export function pageTitle(html) {
  const og = String(html).match(/<meta\b[^>]*property\s*=\s*["']og:title["'][^>]*content\s*=\s*["']([^"']*)["']/i);
  if (og) return htmlToText(og[1]);
  const title = String(html).match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  return title ? htmlToText(decodeEntities(title[1])).replace(/\s*[|\-–—]\s*[^|\-–—]+$/, '').trim() : '';
}

/**
 * Every recipe the page publishes, JSON-LD first, then microdata.
 * Recipes without ingredients are dropped.
 * @param {string} html
 * @returns {PageRecipe[]}
 */
export function extractRecipes(html) {
  const fromLd = recipesFromJsonLd(html).filter((r) => r.ingredients.length > 0);
  if (fromLd.length > 0) return fromLd;
  return recipesFromMicrodata(html);
}
