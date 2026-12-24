/** The tabs' paths, in the order they appear in the tab bar. */
export const TAB_PATHS = ['/', '/recipes', '/settings']

/** Which tab a path belongs to; screens outside the tabs count as the list. */
export function tabIndex(pathname) {
  return Math.max(0, TAB_PATHS.findIndex((path) => path !== '/' && pathname.startsWith(path)))
}

/**
 * Which way to go from one screen to another in the tab bar. Only the tabs
 * themselves count, not deeper screens like the recipe editor.
 * @returns {'right' | 'left' | null} null when this is not a move between two tabs
 */
export function tabDirection(from, to) {
  const a = TAB_PATHS.indexOf(from)
  const b = TAB_PATHS.indexOf(to)
  if (a === -1 || b === -1 || a === b) return null
  return b > a ? 'right' : 'left'
}
