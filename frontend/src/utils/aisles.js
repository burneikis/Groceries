/**
 * Each category (aisle) gets its own colour, used for its dot, its tick boxes
 * and its slice of the progress bar. Colours follow the category id, not its
 * position, so reordering categories never repaints them.
 */
export const AISLE_HUES = [
  '#2E9E52', // green
  '#E5484D', // red
  '#D9822B', // orange
  '#7C5CEF', // violet
  '#0F9F8F', // teal
  '#C2418B', // magenta
  '#9A6B4F', // brown
  '#2D7FF9', // blue
  '#C9A00C', // mustard
  '#F07167', // coral
]

/** What the app calls the place for items with no aisle (shown lower case). */
export const NO_AISLE_LABEL = 'idk'

/** Grey for items with no category. */
export const NO_AISLE_HUE = '#8A8F98'

/**
 * @param {number|null|undefined} categoryId
 * @returns {string} a hex colour
 */
export function aisleHue(categoryId) {
  const id = Number(categoryId)
  if (!categoryId || !Number.isFinite(id)) return NO_AISLE_HUE
  const index = (((Math.trunc(id) - 1) % AISLE_HUES.length) + AISLE_HUES.length) % AISLE_HUES.length
  return AISLE_HUES[index]
}
