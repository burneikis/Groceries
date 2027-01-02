import {
  addToSyncQueue,
  countSyncQueue,
  getSyncQueue,
  removeSyncEntry,
  updateSyncEntry,
} from './db';
import {
  ApiError,
  NetworkError,
  categoriesApi,
  itemsApi,
  mealPlanApi,
  recipesApi,
  recurringApi,
} from './api';

/**
 * Number of times a queued mutation is retried before it is discarded.
 * Only transient failures (5xx, network) count towards this.
 */
const MAX_RETRIES = 5;

/**
 * The single source of truth for offline mutations.
 *
 * Every action the store can queue is declared here together with the call
 * that replays it. Keeping both halves in one place is what prevents the
 * class of bug where the store queues an action nothing knows how to replay.
 *
 * - `run`     replays the mutation against the API.
 * - `refs`    paths inside `data` that hold ids which may be temporary and
 *             therefore need remapping to their real server id before replay.
 *             A trailing `?` marks a reference the change can live without:
 *             if that record was never created (say an aisle whose name
 *             clashed), it is cleared rather than the whole change dropped.
 * - `creates` marks actions that produce a new server record, so the entry's
 *             `tempId` can be mapped onto the returned id.
 */
const ACTIONS = {
  'categories.create': {
    run: (d, changeId) => categoriesApi.create(d.name, changeId),
    creates: true,
  },
  'categories.update': {
    run: (d, changeId) => categoriesApi.update(d.id, d.name, changeId),
    refs: ['id'],
  },
  'categories.delete': {
    run: (d, changeId) => categoriesApi.delete(d.id, changeId),
    refs: ['id'],
  },
  'categories.reorder': {
    run: (d, changeId) => categoriesApi.reorder(d.categories, changeId),
    refs: ['categories[].id'],
  },
  'items.create': {
    run: (d, changeId) => itemsApi.create(d.item, changeId),
    refs: ['item.category_id?'],
    creates: true,
  },
  'items.update': {
    run: (d, changeId) => itemsApi.update(d.id, d.item, changeId, d.base),
    refs: ['id', 'item.category_id?', 'base.category_id?'],
  },
  'items.toggleCheck': {
    run: (d, changeId) => itemsApi.toggleCheck(d.id, d.checked, changeId, d.at),
    refs: ['id'],
  },
  'items.delete': {
    run: (d, changeId) => itemsApi.delete(d.id, changeId),
    refs: ['id'],
  },
  'items.deleteChecked': {
    run: (d, changeId) => itemsApi.deleteChecked(d.ids, changeId, d.at),
    refs: ['ids[]'],
  },
  'items.reorder': {
    run: (d, changeId) => itemsApi.reorder(d.items, changeId),
    refs: ['items[].id'],
  },
  'recipes.create': {
    run: (d, changeId) => recipesApi.create(d.recipe, changeId),
    refs: ['recipe.ingredients[].category_id?'],
    creates: true,
  },
  'recipes.update': {
    run: (d, changeId) => recipesApi.update(d.id, d.recipe, changeId),
    refs: ['id', 'recipe.ingredients[].category_id?'],
  },
  'recipes.delete': {
    run: (d, changeId) => recipesApi.delete(d.id, changeId),
    refs: ['id'],
  },
  'recipes.addToList': {
    run: (d, changeId) => recipesApi.addToList(d.id, changeId),
    refs: ['id'],
  },
  'recipes.removeFromList': {
    run: (d, changeId) => recipesApi.removeFromList(d.id, changeId),
    refs: ['id'],
  },
  'recipes.setRegular': {
    run: (d, changeId) => recipesApi.setRegular(d.id, d.isRegular, changeId),
    refs: ['id'],
  },
  'recurring.create': {
    run: (d, changeId) => recurringApi.create(d.recurring, changeId),
    refs: ['recurring.category_id?'],
    creates: true,
  },
  'recurring.update': {
    run: (d, changeId) => recurringApi.update(d.id, d.recurring, changeId),
    refs: ['id', 'recurring.category_id?'],
  },
  'recurring.delete': {
    run: (d, changeId) => recurringApi.delete(d.id, changeId),
    refs: ['id'],
  },
  'mealplan.confirm': {
    run: (d, changeId) =>
      mealPlanApi.confirm(d.recipeIds, d.excludedIngredientIds, d.recurringItemIds ?? [], changeId),
    refs: ['recipeIds[]', 'recurringItemIds[]'],
  },
};

/**
 * Records created while offline get a negative placeholder id so they can be
 * rendered and referenced before the server has seen them.
 * @returns {number} a temporary, collision-free negative id
 */
let lastTempId = 0;
export function createTempId() {
  // Strictly decreasing, so two records made in the same millisecond never
  // share a placeholder.
  lastTempId = Math.min(-Date.now() - Math.floor(Math.random() * 1000), lastTempId - 1);
  return lastTempId;
}

export const isTempId = (id) => typeof id === 'number' && id < 0;

export const generateChangeId = () =>
  globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2, 11)}`;

/**
 * Placeholder ids that the server has already turned into real ones in this
 * session. Changes queued after the record was created still hold the
 * placeholder, so they are translated with this before they are sent.
 * @type {Map<number, number>}
 */
const resolvedIds = new Map();

/**
 * Queue a mutation for replay once connectivity returns.
 *
 * Every change is written here before it is sent, so a change survives the
 * app being closed, reloaded or killed by iOS while its request is in the
 * air. The changeId travels with it: if the first send did reach the server,
 * the server recognises the retry and does not apply it twice.
 *
 * @param {keyof ACTIONS} action
 * @param {object} data - Arguments for the replayed call
 * @param {number} [tempId] - Placeholder id of a record created offline
 * @param {string} [changeId] - Identifies this change to the server
 * @returns {Promise<number>} the queue entry's key
 */
export async function queueMutation(action, data, tempId, changeId = generateChangeId()) {
  if (!ACTIONS[action]) {
    throw new Error(`Unknown sync action: ${action}`);
  }
  const entry = { action, data, tempId, changeId };
  translateRefs(entry, (value) => (resolvedIds.has(value) ? resolvedIds.get(value) : value));
  return addToSyncQueue(entry);
}

/**
 * Apply `map` to the value at a path. Supports `a`, `a.b`, `a[]` and `a[].b`.
 * @param {object} data
 * @param {string} path
 * @param {(value: any) => any} map
 */
function mapPath(data, path, map) {
  const [head, ...rest] = path.split('.');

  if (head.endsWith('[]')) {
    const key = head.slice(0, -2);
    const list = data?.[key];
    if (!Array.isArray(list)) return;

    if (rest.length === 0) {
      data[key] = list.map(map);
    } else {
      list.forEach((entry) => mapPath(entry, rest.join('.'), map));
    }
    return;
  }

  if (rest.length > 0) {
    mapPath(data?.[head], rest.join('.'), map);
    return;
  }

  if (data && typeof data === 'object' && head in data) {
    data[head] = map(data[head]);
  }
}

const refPaths = (entry) =>
  (ACTIONS[entry.action]?.refs ?? []).map((ref) => ({
    path: ref.replace(/\?$/, ''),
    optional: ref.endsWith('?'),
  }));

/** Run `map` over every id reference in the entry. @returns {boolean} whether anything changed */
function translateRefs(entry, map) {
  let changed = false;
  for (const { path } of refPaths(entry)) {
    mapPath(entry.data, path, (value) => {
      const next = map(value);
      if (next !== value) changed = true;
      return next;
    });
  }
  return changed;
}

/**
 * Swap placeholders for real ids. A placeholder left in an optional
 * reference is cleared; one left in a required reference means the record
 * this change is about was never created.
 * @returns {boolean} true if the entry can be sent
 */
function resolveRefs(entry, idMap) {
  translateRefs(entry, (value) => (idMap.has(value) ? idMap.get(value) : value));

  let ok = true;
  for (const { path, optional } of refPaths(entry)) {
    mapPath(entry.data, path, (value) => {
      if (!isTempId(value)) return value;
      if (optional) return null;
      ok = false;
      return value;
    });
  }
  return ok;
}

/**
 * Write a newly learned real id into every change still waiting in the queue,
 * so the mapping survives the app being closed before they are sent.
 */
async function rewriteQueued(tempId, realId) {
  for (const entry of await getSyncQueue()) {
    if (translateRefs(entry, (value) => (value === tempId ? realId : value))) {
      await updateSyncEntry(entry);
    }
  }
}

/**
 * Note that a record made offline now exists on the server under `realId`,
 * and point every change still waiting in the queue at it.
 */
export async function recordCreated(tempId, realId) {
  resolvedIds.set(tempId, realId);
  await rewriteQueued(tempId, realId);
}

/**
 * True if the change refers to a record that has not been saved yet. Such a
 * change has to wait behind the record's creation in the queue.
 */
export function refersToUnsavedRecord(action, data) {
  let found = false;
  const entry = { action, data: structuredClone(data) };
  translateRefs(entry, (value) => {
    if (isTempId(value) && !resolvedIds.has(value)) found = true;
    return value;
  });
  return found;
}

// --- One sender at a time --------------------------------------------------

const LOCK_NAME = 'groceries-sync';
let localChain = Promise.resolve();

/**
 * Run `fn` while no other send is in progress, so queued changes go out in
 * the order they were made. Uses the Web Locks API where there is one, which
 * also covers the app being open twice (home screen app and a Safari tab).
 * @template T
 * @param {() => Promise<T>} fn
 * @returns {Promise<T>}
 */
export function withSyncLock(fn) {
  if (typeof navigator !== 'undefined' && navigator.locks?.request) {
    return navigator.locks.request(LOCK_NAME, () => fn());
  }
  const run = localChain.then(fn, fn);
  localChain = run.catch(() => {});
  return run;
}

// --- Replaying the queue ---------------------------------------------------

let running = null;
let runAgain = false;

/** True while the queue is being sent. */
export const isSyncing = () => running !== null;

async function flushOnce({ trackOwnChange, onCreated }) {
  const idMap = new Map(resolvedIds);
  const dropped = [];
  let synced = 0;
  let blocked = false;

  const drop = async (entry, reason) => {
    console.warn(`[Sync] Dropping ${entry.action}: ${reason}`);
    await removeSyncEntry(entry.id);
    dropped.push({ action: entry.action, reason });
  };

  for (const entry of await getSyncQueue()) {
    const action = ACTIONS[entry.action];
    if (!action) {
      await drop(entry, 'unknown action');
      continue;
    }

    if (!resolveRefs(entry, idMap)) {
      await drop(entry, 'it refers to something that was never saved');
      continue;
    }

    if (!entry.changeId) {
      // Queued by an older version of the app. Give it an id and keep it,
      // so every retry from now on is recognised as the same change.
      entry.changeId = generateChangeId();
      await updateSyncEntry(entry);
    }
    trackOwnChange?.(entry.changeId);

    try {
      const result = await action.run(entry.data, entry.changeId);

      if (action.creates && entry.tempId != null && result?.id != null) {
        idMap.set(entry.tempId, result.id);
        resolvedIds.set(entry.tempId, result.id);
        // Rewrite later changes before removing this one: if the app is
        // killed in between, the retry of this create is answered by the
        // server with the same record, so nothing is lost either way.
        await rewriteQueued(entry.tempId, result.id);
        await onCreated?.(entry.action, entry.tempId, result);
      }

      await removeSyncEntry(entry.id);
      synced++;
    } catch (error) {
      if (error instanceof NetworkError) {
        // Still offline. Keep this and everything after it for the next run.
        blocked = true;
        break;
      }

      if (error instanceof ApiError && error.isPermanent) {
        await drop(entry, error.message);
        continue;
      }

      const retries = (entry.retries ?? 0) + 1;
      if (retries >= MAX_RETRIES) {
        console.error(`[Sync] Giving up on ${entry.action} after ${retries} attempts:`, error);
        await drop(entry, error.message || 'the server kept failing');
      } else {
        await updateSyncEntry({ ...entry, retries });
        blocked = true;
        break; // Preserve ordering; retry from here on the next run.
      }
    }
  }

  return { synced, failed: dropped.length, dropped, blocked };
}

/**
 * Replay every queued mutation in order.
 *
 * Stops at the first network failure so ordering is preserved and nothing is
 * lost; transient server errors are retried on later runs; only permanent
 * (4xx) failures or entries exceeding MAX_RETRIES are discarded.
 *
 * A call made while a replay is running waits for it, and the replay goes
 * round once more, so a change queued meanwhile is not left behind.
 *
 * @param {object|Function} [options] - or just `trackOwnChange`, as before
 * @param {(changeId: string) => void} [options.trackOwnChange] - Lets the
 *   caller suppress the SSE echo of its own replayed changes.
 * @param {(action: string, tempId: number, record: object) => any} [options.onCreated]
 *   - Called when a record made offline gets its real id.
 * @returns {Promise<{synced: number, failed: number, dropped: object[], remaining: number}>}
 */
export function processQueue(options = {}) {
  const opts = typeof options === 'function' ? { trackOwnChange: options } : options;

  if (running) {
    runAgain = true;
    return running;
  }

  running = (async () => {
    const total = { synced: 0, failed: 0, dropped: [] };
    try {
      let pass;
      do {
        runAgain = false;
        pass = await withSyncLock(() => flushOnce(opts));
        total.synced += pass.synced;
        total.failed += pass.failed;
        total.dropped.push(...pass.dropped);
      } while (runAgain && !pass.blocked);
    } finally {
      running = null;
    }
    return { ...total, remaining: await countSyncQueue() };
  })();

  return running;
}

/**
 * Send one change straight away, for a change made while nothing else is
 * waiting. The change is already in the queue; it leaves the queue once the
 * server has answered, so it is never lost in between.
 *
 * @param {number} entryId - queue key from queueMutation
 * @param {() => Promise<any>} send
 * @returns {Promise<any>} whatever `send` returns
 */
export function sendQueued(entryId, send) {
  return withSyncLock(async () => {
    const result = await send();
    await removeSyncEntry(entryId);
    return result;
  });
}

/** Remove a queued change the server refused, after it was tried directly. */
export const discardQueued = (entryId) => removeSyncEntry(entryId);

// --- When to replay --------------------------------------------------------

/** First wait before retrying a queue that could not be sent. */
const RETRY_BASE_MS = 2000;
/** Longest wait between retries while changes are waiting. */
const RETRY_MAX_MS = 30000;

/**
 * Keep trying to send the queue until it is empty.
 *
 * The `online` event alone is not enough on an iPhone: on one bar of signal
 * the phone still counts as online, so no event ever comes, and a change
 * that failed once would wait until the app was restarted. Instead this
 * retries with growing waits while anything is queued, and tries at once
 * whenever there is reason to think the connection is back: the `online`
 * event, the app coming back to the foreground, or the caller's own signal
 * (such as the live connection reopening).
 *
 * @param {() => Promise<{remaining: number}>} flush
 * @returns {{kick: () => Promise<void>, nudge: () => void, retryLater: () => void, stop: () => void}}
 */
export function startSyncLoop(flush) {
  let timer = null;
  let delay = RETRY_BASE_MS;
  let stopped = false;

  const schedule = () => {
    if (stopped || timer) return;
    const jitter = 0.8 + Math.random() * 0.4;
    timer = setTimeout(run, delay * jitter);
    delay = Math.min(delay * 2, RETRY_MAX_MS);
  };

  async function run() {
    clearTimeout(timer);
    timer = null;
    if (stopped) return;

    let remaining = 0;
    try {
      ({ remaining } = await flush());
    } catch (error) {
      console.error('[Sync] Flush failed:', error);
      remaining = 1;
    }

    if (stopped) return;
    if (remaining > 0) {
      // A suspended app's timers stop anyway; the foreground event resumes.
      if (typeof document === 'undefined' || !document.hidden) schedule();
    } else {
      delay = RETRY_BASE_MS;
    }
  }

  const kick = () => {
    delay = RETRY_BASE_MS;
    return run();
  };

  return withListeners({
    kick,
    /** Send soon, unless a retry is already planned. */
    nudge: () => {
      if (!timer && !stopped) timer = setTimeout(run, 0);
    },
    /** A send just failed for lack of signal: retry after a pause. */
    retryLater: schedule,
    stop: () => {
      stopped = true;
      clearTimeout(timer);
    },
  });
}

/** Attach the loop to the events that suggest the connection is back. */
function withListeners(loop) {
  const { kick } = loop;

  const onVisible = () => {
    if (!document.hidden) kick();
  };

  window.addEventListener('online', kick);
  window.addEventListener('pageshow', kick);
  document.addEventListener('visibilitychange', onVisible);

  return {
    ...loop,
    stop: () => {
      loop.stop();
      window.removeEventListener('online', kick);
      window.removeEventListener('pageshow', kick);
      document.removeEventListener('visibilitychange', onVisible);
    },
  };
}
