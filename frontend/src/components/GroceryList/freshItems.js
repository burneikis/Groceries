/**
 * Remembers which list items have already been on screen, so that only items
 * that arrive later (added here, by a recipe, or from another phone) slide in.
 * Items present when the list first loads appear without an animation.
 */
const seen = new Set()
let listShown = false

/** Mark the items that are on screen now as already seen. */
export function markSeen(ids) {
  ids.forEach((id) => seen.add(id))
  listShown = true
}

/** Should a row for this item animate in? */
export function isFresh(id) {
  return listShown && !seen.has(id)
}
