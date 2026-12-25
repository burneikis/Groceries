/**
 * Helpers for turning an import preview from the server into the recipe
 * editor's draft, and for wording import problems.
 */

/** True when text is (only) a web link. */
export function looksLikeLink(text) {
  return /^https?:\/\/\S+\.\S+$/i.test(String(text ?? '').trim())
}

/** The site's name for a "from …" line: "recipetineats.com". */
export function siteName(url) {
  try {
    return new URL(url).hostname.replace(/^www\./, '')
  } catch {
    return ''
  }
}

/** What the app says for each reason an import can fail. */
export const IMPORT_PROBLEMS = {
  bad_url: 'That doesn’t look like a web link.',
  private_address: 'That link points inside your own network, so it can’t be imported.',
  blocked: 'That site doesn’t let the app read it. Paste the ingredient list instead.',
  timeout: 'The site took too long to answer.',
  not_html: 'That link isn’t a recipe page.',
  too_big: 'That page is too big to read.',
  fetch_failed: 'The site couldn’t be reached.',
  no_recipe: 'There’s no recipe on that page that the app can read. Paste the ingredient list instead.',
  empty: 'There are no ingredients in that text.',
  offline: 'Importing needs a connection.',
}

/** Problems after which the paste box is the way forward. */
export const PASTE_INSTEAD = new Set(['blocked', 'no_recipe', 'not_html', 'fetch_failed', 'too_big', 'timeout'])

/** An editor ingredient row from a draft row. */
const toRow = (ing) => ({
  name: ing.name ?? '',
  amount: ing.amount ?? '',
  description: ing.description ?? '',
  category_id: ing.category_id ?? '',
  aisle_source: ing.aisle_source ?? null,
  unsure: Boolean(ing.unsure),
  raw: ing.raw ?? '',
  // Amounts as published, for rescaling without piling up rounding.
  base_amount: ing.amount ?? '',
})

/**
 * The editor's saved draft for an import preview.
 * @param {object} preview - `{ draft, duplicate, same_name }` from the server
 * @param {object} [extra]
 * @param {number} [extra.importId] - a share-sheet import being reviewed
 */
export function editorDraftFromPreview(preview, { importId = null } = {}) {
  const { draft } = preview
  return {
    name: draft.name ?? '',
    is_regular: false,
    source_url: draft.source_url ?? null,
    servings: draft.servings ?? null,
    base_servings: draft.servings ?? null,
    yield_text: draft.yield_text ?? null,
    ingredients: (draft.ingredients ?? []).map(toRow),
    left_out: (draft.left_out ?? []).map(toRow),
    duplicate: preview.duplicate ?? null,
    same_name: preview.same_name ?? null,
    import_id: importId,
  }
}

/** Short date for "You imported this on 3 Dec". */
export function shortDate(value) {
  const date = new Date(String(value).includes('T') ? value : `${String(value).replace(' ', 'T')}Z`)
  if (Number.isNaN(date.getTime())) return ''
  return date.toLocaleDateString(undefined, { day: 'numeric', month: 'short' })
}
