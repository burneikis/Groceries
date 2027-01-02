/**
 * Learning the order things are picked up in the shop.
 *
 * Every tick is kept in `tick_log`. From that log we find the real shopping
 * trips and, per aisle, the order items were ticked off; new list items are
 * then slotted into that order (see itemPlacement.js).
 */
import { normalizeName } from '../utils/names.js';

/** A pause this long between ticks starts a new trip. */
const TRIP_GAP_MS = 30 * 60 * 1000;

/** Ticks closer together than this count as one moment. */
const MOMENT_GAP_MS = 10 * 1000;

/**
 * What makes a run of ticks a shopping trip. Ticking everything off at home
 * takes seconds and just follows the screen, so learning from it would only
 * reinforce whatever order the list already had.
 */
const MIN_TRIP_MS = 5 * 60 * 1000;
const MIN_MOMENTS = 5;

/** How much of the log is read; about a year of weekly shops. */
const MAX_LOG_ROWS = 3000;

/** @returns {string} what an item is called in the learned order */
const shopKey = (name) => normalizeName(String(name ?? '').replace(/[^\p{L}\p{N}]+/gu, ' '));

/**
 * When a change was really made. A phone that was offline sends its ticks
 * late, so it says when each happened; a time in the future is not believed.
 * @param {unknown} at - ms since the epoch, as sent by the client
 * @param {number} [now]
 * @returns {number}
 */
export function changeTime(at, now = Date.now()) {
  return Number.isFinite(at) && at > 0 ? Math.min(Math.trunc(at), now) : now;
}

/** Record an item being ticked or unticked. */
export function logTick(db, item, checked, at) {
  db.prepare('INSERT INTO tick_log (action, item_id, name, category_id, at) VALUES (?, ?, ?, ?, ?)')
    .run(checked ? 'tick' : 'untick', item.id, item.name, item.category_id, changeTime(at));
}

/** Record the ticked items being cleared, which ends a trip. */
export function logClear(db, at) {
  db.prepare("INSERT INTO tick_log (action, at) VALUES ('clear', ?)").run(changeTime(at));
}

/**
 * Split the log into runs of ticks, keeping only those that look like a shop.
 * @param {object[]} log - tick_log rows, oldest first
 * @returns {object[][]} each trip's ticks in order; an item ticked twice
 *   counts once, at its last tick, and one left unticked not at all
 */
export function findTrips(log) {
  const runs = [];
  let run = [];
  const endRun = () => {
    if (run.length > 0) runs.push(run);
    run = [];
  };
  for (const row of log) {
    if (row.action === 'clear') {
      endRun();
      continue;
    }
    if (run.length > 0 && row.at - run.at(-1).at > TRIP_GAP_MS) endRun();
    run.push(row);
  }
  endRun();

  return runs
    .map((rows) => {
      const ticked = new Map();
      for (const row of rows) {
        ticked.delete(row.item_id);
        if (row.action === 'tick') ticked.set(row.item_id, row);
      }
      return [...ticked.values()];
    })
    .filter((ticks) => {
      if (ticks.length === 0 || ticks.at(-1).at - ticks[0].at < MIN_TRIP_MS) return false;
      const moments = ticks.filter((t, i) => i === 0 || t.at - ticks[i - 1].at >= MOMENT_GAP_MS);
      return moments.length >= MIN_MOMENTS;
    });
}

/**
 * Update an aisle's order with a newer trip: the items on the trip take the
 * trip's order among the places they already held, items not on it stay put,
 * and new ones go right after whatever was picked up before them.
 * @param {string[]} order
 * @param {string[]} trip - distinct keys, in the order they were ticked
 * @returns {string[]}
 */
export function mergeTrip(order, trip) {
  const known = new Set(order);
  const onTrip = new Set(trip);
  const rearranged = trip.filter((key) => known.has(key));
  const merged = order.map((key) => (onTrip.has(key) ? rearranged.shift() : key));

  trip.forEach((key, i) => {
    if (known.has(key)) return;
    merged.splice(i === 0 ? 0 : merged.indexOf(trip[i - 1]) + 1, 0, key);
  });
  return merged;
}

/**
 * The learned order of every aisle.
 * @param {import('better-sqlite3').Database} db
 * @returns {Map<number|null, string[]>} category id → item keys in shop order
 */
export function loadShopOrder(db) {
  const log = db
    .prepare('SELECT * FROM (SELECT * FROM tick_log ORDER BY at DESC, id DESC LIMIT ?) ORDER BY at, id')
    .all(MAX_LOG_ROWS);

  const order = new Map();
  for (const ticks of findTrips(log)) {
    const byAisle = new Map();
    for (const { name, category_id: aisle } of ticks) {
      const key = shopKey(name);
      if (!key) continue;
      if (!byAisle.has(aisle)) byAisle.set(aisle, new Set());
      byAisle.get(aisle).add(key);
    }
    for (const [aisle, keys] of byAisle) {
      order.set(aisle, mergeTrip(order.get(aisle) ?? [], [...keys]));
    }
  }
  return order;
}

/**
 * Where an item comes in its aisle. A name never bought before uses the most
 * similar one that was: "baby cos lettuce" goes just after "cos lettuce".
 * @param {string[]} aisleOrder
 * @param {string} name
 * @returns {number} Infinity when nothing is known, so it sorts last
 */
export function shopRank(aisleOrder, name) {
  const key = shopKey(name);
  if (!key) return Infinity;

  const exact = aisleOrder.indexOf(key);
  if (exact !== -1) return exact;

  const contains = (longer, shorter) => ` ${longer} `.includes(` ${shorter} `);
  let best = null;
  for (const known of aisleOrder) {
    // Prefer a known name inside this one, the longest (most specific) first;
    // otherwise the known name that adds the least to it.
    let score = null;
    if (contains(key, known)) score = known.length;
    else if (contains(known, key)) score = -known.length;
    if (score !== null && (best === null || score > best.score)) best = { known, score };
  }
  return best ? aisleOrder.indexOf(best.known) + 0.5 : Infinity;
}
