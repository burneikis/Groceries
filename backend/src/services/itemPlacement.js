import { normalizeName } from '../utils/names.js';
import { loadShopOrder, shopRank } from './shopOrder.js';

/**
 * Find an unchecked item that is the same ingredient as `name`
 * (case-insensitive, plural-insensitive).
 *
 * @param {import('better-sqlite3').Database} db
 * @param {string} name
 * @returns {object|undefined} the matching row, latest position first
 */
export function findDuplicateItem(db, name) {
  const key = normalizeName(name);
  if (!key) return undefined;

  return db
    .prepare('SELECT id, name, category_id, position_in_list FROM items WHERE checked = 0 ORDER BY position_in_list ASC')
    .all()
    .find((row) => normalizeName(row.name) === key);
}

/**
 * The position that puts a new item in shop order among the unchecked items
 * of its aisle: before the first one picked up later than it. Nothing already
 * on the list moves, so an order the user dragged stays as it is; the new
 * position falls between its neighbours and may be a fraction.
 *
 * @param {import('better-sqlite3').Database} db
 * @param {string} name
 * @param {number|null} categoryId
 * @param {Map<number|null, string[]>} shopOrder
 * @returns {number|null} null when it belongs at the end of the aisle
 */
function shopPosition(db, name, categoryId, shopOrder) {
  const aisleOrder = shopOrder.get(categoryId ?? null);
  if (!aisleOrder) return null;
  const rank = shopRank(aisleOrder, name);
  if (rank === Infinity) return null;

  const aisle = db
    .prepare(`
      SELECT name, position_in_list FROM items
      WHERE checked = 0 AND category_id IS ?
      ORDER BY position_in_list ASC, created_at ASC, id ASC
    `)
    .all(categoryId ?? null);
  const next = aisle.findIndex((row) => shopRank(aisleOrder, row.name) > rank);
  if (next === -1) return null;

  const after = aisle[next].position_in_list ?? 0;
  return next === 0 ? after - 1 : ((aisle[next - 1].position_in_list ?? 0) + after) / 2;
}

/**
 * Work out where a new item should go. Duplicates end up next to each other:
 * the new item takes the existing one's category and position, and the
 * canonical ordering breaks that tie by created_at, so it lands directly
 * after without renumbering the rest of the list. Anything else goes where
 * it is usually picked up in the shop, or last if that isn't known.
 *
 * @param {import('better-sqlite3').Database} db
 * @param {string} name
 * @param {number|null} categoryId - category chosen for the new item
 * @param {object} [options]
 * @param {number} [options.fallbackPosition] - position at the end of the list
 * @param {boolean} [options.preferGivenCategory] - keep `categoryId` even when a
 *   duplicate sits in another category (used for user-chosen categories)
 * @param {Map<number|null, string[]>} [options.shopOrder] - from
 *   `loadShopOrder`, to read it once when adding many items
 * @returns {{ position: number, categoryId: number|null }}
 */
export function placeItem(
  db,
  name,
  categoryId,
  { fallbackPosition, preferGivenCategory, shopOrder = loadShopOrder(db) } = {}
) {
  const duplicate = findDuplicateItem(db, name);
  if (duplicate) {
    return {
      position: duplicate.position_in_list,
      categoryId: preferGivenCategory ? categoryId ?? null : duplicate.category_id ?? categoryId ?? null
    };
  }

  const position = shopPosition(db, name, categoryId, shopOrder);
  if (position !== null) return { position, categoryId };

  const { max } = db.prepare('SELECT MAX(position_in_list) as max FROM items').get();
  return { position: fallbackPosition ?? (max || 0) + 1, categoryId };
}
