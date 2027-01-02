import { create } from 'zustand';
import {
  NetworkError,
  categoriesApi,
  itemsApi,
  mealPlanApi,
  recipesApi,
  recipeImportsApi,
  recurringApi,
} from '../services/api';
import * as db from '../services/db';
import {
  createTempId,
  discardQueued,
  isSyncing,
  isTempId,
  processQueue,
  queueMutation,
  recordCreated,
  refersToUnsavedRecord,
  sendQueued,
  startSyncLoop,
} from '../services/sync';
import LiveUpdatesService from '../services/liveUpdates';
import { positionForToggle, sortItems } from '../utils/sortItems';

/**
 * Only a genuine transport failure means "we are offline". Anything else
 * (including bugs in our own success path) must surface as a real error
 * rather than being silently queued for later replay.
 */
const isOfflineError = (error) => error instanceof NetworkError;

/** Shortest time "Syncing" stays in the list header. */
export const MIN_SYNCING_MS = 700;

/** How long a changeId is remembered so its SSE echo can be ignored. */
const ECHO_WINDOW_MS = 30000;

/** The editable fields of an item, as sent with an edit for the server's merge. */
const itemBase = (item) =>
  item && {
    name: item.name ?? null,
    description: item.description ?? null,
    amount: item.amount ?? null,
    category_id: item.category_id ?? null,
  };

/** Say what happened to changes the server would not take. */
const describeDropped = (dropped) => {
  const n = dropped.length;
  const what = n === 1 ? 'A change you made offline' : `${n} changes you made offline`;
  return `${what} couldn't be saved: ${dropped[0].reason}`;
};

const useStore = create((set, get) => {
  /** Runs the queue; set up by initOfflineSupport. */
  let syncLoop = null;
  /** Counts local changes, so a fetch that raced one can be told apart. */
  let localChanges = 0;
  /** The resync in progress, so overlapping triggers share it. */
  let resyncing = null;

  /**
   * "Syncing" in the list header. It stays up for at least MIN_SYNCING_MS,
   * so a quick sync reads as a word rather than a flicker.
   */
  let syncingSince = 0;
  let syncingTimer = null;
  const startSyncing = () => {
    clearTimeout(syncingTimer);
    if (!get().syncing) syncingSince = Date.now();
    set({ syncing: true });
  };
  const stopSyncing = () => {
    clearTimeout(syncingTimer);
    const wait = MIN_SYNCING_MS - (Date.now() - syncingSince);
    if (wait <= 0) set({ syncing: false });
    else syncingTimer = setTimeout(() => set({ syncing: false }), wait);
  };

  /**
   * Runs a mutation with a consistent offline story.
   *
   * @param {object} steps
   * @param {() => Promise<void>} [steps.optimistic] - Applied before the request
   * @param {(changeId: string) => Promise<any>} steps.remote - The API call
   * @param {() => Promise<any>} [steps.offline] - Local-only fallback; its
   *   return value becomes the mutation's result
   * @param {() => {action: string, data: object, tempId?: number}} [steps.queue]
   *   - Describes how to replay this mutation once back online
   * @param {(error: Error) => Promise<void>} [steps.revert] - Undo the
   *   optimistic update when the server rejects the change
   */
  const mutate = async ({ optimistic, remote, offline, queue, revert }) => {
    const changeId = get().generateChangeId();
    get().trackOwnChange(changeId); // Track before the call to avoid an echo race
    localChanges++;

    await optimistic?.();

    // Outbox first: the change is saved before it is sent, so it survives
    // the app being killed or reloaded mid-request. If earlier changes are
    // still waiting, this one waits behind them so the server sees them in
    // the order they were made.
    let entryId = null;
    let described = null;
    let waiting = false;
    if (queue) {
      waiting = isSyncing() || (await db.countSyncQueue()) > 0;
      described = queue();
      entryId = await queueMutation(described.action, described.data, described.tempId, changeId);
      waiting ||= refersToUnsavedRecord(described.action, described.data);
      await get().refreshPendingSyncs();
    }

    const keepLocally = async (retryLater) => {
      if (retryLater) set({ syncBlocked: true }); // this send just failed
      const result = await offline?.();
      if (retryLater) syncLoop?.retryLater();
      else syncLoop?.nudge();
      return result;
    };

    if (waiting) return keepLocally(false);

    try {
      const result = entryId == null
        ? await remote(changeId)
        : await sendQueued(entryId, () => remote(changeId));
      if (described?.tempId != null && result?.id != null) {
        await recordCreated(described.tempId, result.id);
      }
      if (entryId != null) await get().refreshPendingSyncs();
      return result;
    } catch (error) {
      if (!isOfflineError(error)) {
        if (entryId != null) {
          await discardQueued(entryId);
          await get().refreshPendingSyncs();
        }
        await revert?.(error);
        throw error;
      }
      return keepLocally(true);
    }
  };

  /**
   * A record made offline has been saved and has its real id: put the real
   * record in place of the placeholder, and point anything that referred to
   * the placeholder at the real id.
   */
  const replaceCreated = async (action, tempId, record) => {
    if (action === 'items.create') {
      const temp = get().items.find((i) => i.id === tempId);
      // Keep a tick made while the add was still waiting.
      const saved = temp ? { ...record, checked: temp.checked } : record;
      set((s) => ({
        items: sortItems([...s.items.filter((i) => i.id !== tempId && i.id !== record.id), saved]),
      }));
      await db.deleteItemLocal(tempId);
      await db.saveItem(saved);
    } else if (action === 'categories.create') {
      const swap = (r) => (r.category_id === tempId ? { ...r, category_id: record.id } : r);
      set((s) => ({
        categories: s.categories.map((c) => (c.id === tempId ? { ...c, ...record } : c)),
        items: s.items.map(swap),
        recurringItems: s.recurringItems.map(swap),
        recipes: s.recipes.map((r) => ({ ...r, ingredients: r.ingredients?.map(swap) })),
      }));
      await Promise.all([
        persistCategories(),
        db.saveItems(get().items),
        db.saveRecurringItems(get().recurringItems),
        db.saveRecipes(get().recipes),
      ]);
    } else if (action === 'recipes.create') {
      set((s) => ({
        recipes: [...s.recipes.filter((r) => r.id !== tempId && r.id !== record.id), record],
      }));
      await db.deleteRecipeLocal(tempId);
      await db.saveRecipe(record);
    } else if (action === 'recurring.create') {
      await removeRecurring(tempId);
      await putRecurring(record);
    }
  };

  /** Persist the current categories array to IndexedDB. */
  const persistCategories = () => db.saveCategories(get().categories);

  /** Replace one recurring item in state and IndexedDB. */
  const putRecurring = async (recurring) => {
    set((s) => ({
      recurringItems: s.recurringItems.some((r) => r.id === recurring.id)
        ? s.recurringItems.map((r) => (r.id === recurring.id ? recurring : r))
        : [...s.recurringItems, recurring],
    }));
    await db.saveRecurringItem(recurring);
  };

  const removeRecurring = async (id) => {
    set((s) => ({ recurringItems: s.recurringItems.filter((r) => r.id !== id) }));
    await db.deleteRecurringItemLocal(id);
  };

  /** Mirror the server: deleting a category leaves its recurring items uncategorised. */
  const detachRecurringFromCategory = async (categoryId) => {
    const affected = get().recurringItems.filter((r) => r.category_id === categoryId);
    if (affected.length === 0) return;
    set((s) => ({
      recurringItems: s.recurringItems.map((r) =>
        r.category_id === categoryId ? { ...r, category_id: null, category_name: null } : r
      ),
    }));
    await db.saveRecurringItems(get().recurringItems);
  };

  /**
   * Shared fetch-with-cache-fallback used by every collection.
   * @param {'categories'|'items'|'recipes'|'recurringItems'} key
   * @param {() => Promise<object[]>} fetchRemote
   * @param {(data: object[]) => Promise<void>} saveLocal
   * @param {() => Promise<object[]>} readLocal
   */
  const fetchCollection = async (key, fetchRemote, saveLocal, readLocal) => {
    // Show the saved copy at once. In a shop with one bar of signal the
    // request can take a while, and the list should not sit empty meanwhile.
    if (get()[key].length === 0) {
      const cached = await readLocal().catch(() => []);
      if (cached.length > 0 && get()[key].length === 0) set({ [key]: cached });
    }
    set((s) => ({ loading: { ...s.loading, [key]: s[key].length === 0 } }));

    const changesBefore = localChanges;
    try {
      const data = await fetchRemote();

      // Changes made here that the server has not seen yet (or that were
      // made while this request was out) would vanish under the server's
      // copy. Keep what is on screen; the catch-up after the queue is sent
      // brings the server's side in.
      const pending = isSyncing() || (await db.countSyncQueue()) > 0;
      if (pending || localChanges !== changesBefore) {
        set((s) => ({ loading: { ...s.loading, [key]: false } }));
        if (pending) syncLoop?.nudge();
        return;
      }

      await saveLocal(data);
      set((s) => ({ [key]: data, loading: { ...s.loading, [key]: false } }));
    } catch (error) {
      if (!isOfflineError(error)) {
        set((s) => ({ error: error.message, loading: { ...s.loading, [key]: false } }));
        return;
      }
      const cached = await readLocal();
      set((s) => ({ [key]: cached, loading: { ...s.loading, [key]: false } }));
    }
  };

  /** Fetch every collection from the server. */
  const fetchAll = () => {
    const { fetchCategories, fetchItems, fetchRecipes, fetchRecurringItems } = get();
    return Promise.all([fetchCategories(), fetchItems(), fetchRecipes(), fetchRecurringItems()]);
  };

  /**
   * Send whatever is queued. Once nothing is left, fetch the server's copy,
   * so changes made on other phones meanwhile show up.
   */
  const flush = async () => {
    // Only say "Syncing" when there is something to send; the loop also
    // runs with an empty queue whenever the app comes to the front.
    const showing = (await db.countSyncQueue()) > 0;
    if (showing) startSyncing();
    try {
      const result = await processQueue({
        trackOwnChange: get().trackOwnChange,
        onCreated: replaceCreated,
      });
      if (result.dropped?.length > 0) set({ error: describeDropped(result.dropped) });
      // Changes still waiting after a try means they could not get through.
      set({ syncBlocked: result.remaining > 0 });
      if (result.synced > 0 && result.remaining === 0) await fetchAll();
      await get().refreshPendingSyncs();
      return result;
    } finally {
      if (showing && !resyncing) stopSyncing();
    }
  };

  return {
    // State
    categories: [],
    items: [],
    recipes: [],
    recurringItems: [],
    /** Recipes sent from the share sheet, waiting to be reviewed. Online only. */
    recipeImports: [],
    loading: { categories: false, items: false, recipes: false, recurringItems: false },
    error: null,
    isOnline: navigator.onLine,
    pendingSyncs: 0,
    /** Sending queued changes, or catching up after a reconnect. */
    syncing: false,
    /** The last try to send queued changes did not get through. */
    syncBlocked: false,
    mealPlan: { suggestions: [], pool: [], loading: false, error: null },
    theme: 'system', // 'light' | 'dark' | 'system'
    resolvedTheme: 'light',
    ownChangeIds: new Set(), // Our own changes, to suppress SSE echoes
    liveUpdatesConnected: false,

    /** Re-read the queue length rather than tracking it by hand. */
    refreshPendingSyncs: async () => {
      set({ pendingSyncs: await db.countSyncQueue() });
    },

    // --- Offline support ---------------------------------------------------

    initOfflineSupport: () => {
      const updateOnlineStatus = (event) => {
        // Back online: the next try decides whether changes get through.
        set({ isOnline: navigator.onLine, ...(event?.type === 'online' ? { syncBlocked: false } : {}) });
      };
      window.addEventListener('online', updateOnlineStatus);
      window.addEventListener('offline', updateOnlineStatus);

      // Ask iOS not to clear this app's saved list and queue when space runs low.
      navigator.storage?.persist?.().catch(() => {});
      // Older versions kept stale API answers in a service-worker cache.
      globalThis.caches?.delete('api-cache').catch(() => {});

      syncLoop = startSyncLoop(flush);

      // Send anything left over from a previous session.
      get()
        .refreshPendingSyncs()
        .then(() => (get().pendingSyncs > 0 ? syncLoop?.kick() : null))
        .catch((error) => console.error('[Sync] Startup flush failed:', error));

      return () => {
        window.removeEventListener('online', updateOnlineStatus);
        window.removeEventListener('offline', updateOnlineStatus);
        syncLoop?.stop();
        syncLoop = null;
      };
    },

    /**
     * Catch up after time away (the live connection dropped, or the app was
     * in the background): send queued changes, then fetch everything.
     */
    resync: () => {
      if (resyncing) return resyncing;
      startSyncing();
      resyncing = (async () => {
        try {
          const { remaining } = await flush();
          if (remaining === 0) await fetchAll();
        } catch (error) {
          console.error('[Sync] Catching up failed:', error);
        } finally {
          resyncing = null;
          stopSyncing();
        }
      })();
      return resyncing;
    },

    // --- Theme -------------------------------------------------------------

    applyTheme: () => {
      const { theme } = get();
      const resolved = theme === 'system'
        ? (window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light')
        : theme;

      document.documentElement.classList.toggle('dark', resolved === 'dark');
      document
        .querySelector('meta[name="theme-color"]')
        ?.setAttribute('content', resolved === 'dark' ? '#0e0e11' : '#ffffff');

      set({ resolvedTheme: resolved });
    },

    setTheme: (theme) => {
      set({ theme });
      localStorage.setItem('theme', theme);
      get().applyTheme();
    },

    initTheme: () => {
      const savedTheme = localStorage.getItem('theme');
      if (['light', 'dark', 'system'].includes(savedTheme)) {
        set({ theme: savedTheme });
      }
      get().applyTheme();

      const mediaQuery = window.matchMedia('(prefers-color-scheme: dark)');
      const handleChange = () => {
        if (get().theme === 'system') get().applyTheme();
      };
      mediaQuery.addEventListener('change', handleChange);
      return () => mediaQuery.removeEventListener('change', handleChange);
    },

    // --- Live updates (SSE) ------------------------------------------------

    generateChangeId: () => `${Date.now()}-${Math.random().toString(36).slice(2, 9)}`,

    trackOwnChange: (changeId) => {
      if (!changeId) return;
      set((s) => ({ ownChangeIds: new Set(s.ownChangeIds).add(changeId) }));

      setTimeout(() => {
        set((s) => {
          const ids = new Set(s.ownChangeIds);
          ids.delete(changeId);
          return { ownChangeIds: ids };
        });
      }, ECHO_WINDOW_MS);
    },

    handleRemoteChange: async (event) => {
      const { type, data, changeId } = event;

      if (changeId && get().ownChangeIds.has(changeId)) return; // Our own echo

      const handlers = {
        'item-created': async () => {
          if (get().items.some((i) => i.id === data.id)) return;
          set((s) => ({ items: sortItems([...s.items, data]) }));
          await db.saveItem(data);
        },
        'item-updated': async () => {
          // Upsert: if the item's creation was missed, it still appears.
          set((s) => ({ items: sortItems([...s.items.filter((i) => i.id !== data.id), data]) }));
          await db.saveItem(data);
        },
        'item-deleted': async () => {
          set((s) => ({ items: s.items.filter((i) => i.id !== data.id) }));
          await db.deleteItemLocal(data.id);
        },
        'items-deleted-checked': async () => {
          const removed = new Set(data.ids ?? []);
          set((s) => ({ items: s.items.filter((i) => !removed.has(i.id)) }));
          await Promise.all([...removed].map((id) => db.deleteItemLocal(id)));
        },
        'items-reordered': async () => {
          // The server's list cannot include items added here and not yet saved.
          const unsaved = get().items.filter((i) => isTempId(i.id));
          set({ items: sortItems([...data, ...unsaved]) });
          await db.saveItems(get().items);
        },
        'category-created': async () => {
          if (get().categories.some((c) => c.id === data.id)) return;
          set((s) => ({ categories: [...s.categories, data] }));
          await persistCategories();
        },
        'category-updated': async () => {
          set((s) => ({
            categories: s.categories.some((c) => c.id === data.id)
              ? s.categories.map((c) => (c.id === data.id ? data : c))
              : [...s.categories, data],
          }));
          await persistCategories();
        },
        'category-deleted': async () => {
          set((s) => ({ categories: s.categories.filter((c) => c.id !== data.id) }));
          await persistCategories();
          await detachRecurringFromCategory(data.id);
        },
        'categories-reordered': async () => {
          const unsaved = get().categories.filter((c) => isTempId(c.id));
          set({ categories: [...data, ...unsaved] });
          await persistCategories();
        },
        'recipe-created': async () => {
          if (get().recipes.some((r) => r.id === data.id)) return;
          set((s) => ({ recipes: [...s.recipes, data] }));
          await db.saveRecipe(data);
        },
        'recipe-updated': async () => {
          set((s) => ({
            recipes: s.recipes.some((r) => r.id === data.id)
              ? s.recipes.map((r) => (r.id === data.id ? data : r))
              : [...s.recipes, data],
          }));
          await db.saveRecipe(data);
        },
        'recipe-deleted': async () => {
          set((s) => ({ recipes: s.recipes.filter((r) => r.id !== data.id) }));
          await db.deleteRecipeLocal(data.id);
        },
        'recipe-import-added': () => {
          set((s) => ({
            recipeImports: [...s.recipeImports.filter((r) => r.id !== data.id), data],
          }));
        },
        'recipe-import-removed': () => {
          set((s) => ({ recipeImports: s.recipeImports.filter((r) => r.id !== data.id) }));
        },
        'recurring-created': () => putRecurring(data),
        'recurring-updated': () => putRecurring(data),
        'recurring-deleted': () => removeRecurring(data.id),
      };

      const handler = handlers[type];
      if (!handler) {
        console.warn('[LiveUpdates] Unknown event type:', type);
        return;
      }

      try {
        await handler();
      } catch (error) {
        console.error('[LiveUpdates] Error processing remote change:', error);
      }
    },

    initLiveUpdates: () => {
      const liveUpdates = new LiveUpdatesService();
      // Same-origin by default so the stream works from any device on the network
      const apiUrl = import.meta.env.VITE_API_URL || window.location.origin;

      liveUpdates.connect(
        `${apiUrl}/api/events`,
        get().handleRemoteChange,
        (connected) => set({ liveUpdatesConnected: connected }),
        // Events sent while the stream was down were missed: catch up.
        () => get().resync()
      );

      return () => liveUpdates.disconnect();
    },

    // --- Categories --------------------------------------------------------

    fetchCategories: () =>
      fetchCollection('categories', categoriesApi.getAll, db.saveCategories, db.getCategories),

    createCategory: (name) => {
      const tempId = createTempId();
      return mutate({
        remote: async (changeId) => {
          const category = await categoriesApi.create(name, changeId);
          set((s) => ({ categories: [...s.categories, category] }));
          await persistCategories();
          return category;
        },
        offline: async () => {
          const category = { id: tempId, name, sort_order: get().categories.length + 1 };
          set((s) => ({ categories: [...s.categories, category] }));
          await persistCategories();
          return category;
        },
        queue: () => ({ action: 'categories.create', data: { name }, tempId }),
      });
    },

    updateCategory: (id, name) =>
      mutate({
        remote: async (changeId) => {
          const updated = await categoriesApi.update(id, name, changeId);
          set((s) => ({ categories: s.categories.map((c) => (c.id === id ? updated : c)) }));
          await persistCategories();
        },
        offline: async () => {
          set((s) => ({ categories: s.categories.map((c) => (c.id === id ? { ...c, name } : c)) }));
          await persistCategories();
        },
        queue: () => ({ action: 'categories.update', data: { id, name } }),
      }),

    deleteCategory: (id) => {
      const removeLocally = async () => {
        set((s) => ({ categories: s.categories.filter((c) => c.id !== id) }));
        await persistCategories();
        await detachRecurringFromCategory(id);
      };
      return mutate({
        remote: async (changeId) => {
          await categoriesApi.delete(id, changeId);
          await removeLocally();
        },
        offline: removeLocally,
        queue: () => ({ action: 'categories.delete', data: { id } }),
      });
    },

    reorderCategories: (reordered) => {
      const updates = reordered.map((cat, i) => ({ id: cat.id, sort_order: i + 1 }));
      const previous = get().categories;

      return mutate({
        optimistic: async () => {
          const optimistic = reordered.map((cat, i) => ({ ...cat, sort_order: i + 1 }));
          set({ categories: optimistic });
          await db.saveCategories(optimistic);
        },
        remote: async (changeId) => {
          const categories = await categoriesApi.reorder(updates, changeId);
          set({ categories });
          await db.saveCategories(categories);
        },
        queue: () => ({ action: 'categories.reorder', data: { categories: updates } }),
        revert: async () => {
          set({ categories: previous });
          await db.saveCategories(previous);
        },
      });
    },

    // --- Items -------------------------------------------------------------

    fetchItems: () => fetchCollection('items', itemsApi.getAll, db.saveItems, db.getItems),

    createItem: (item) => {
      const tempId = createTempId();
      const now = new Date().toISOString();
      const tempItem = { id: tempId, ...item, checked: 0, created_at: now, updated_at: now };

      return mutate({
        // Show the item at once; on a slow connection the server's answer
        // can take seconds.
        optimistic: async () => {
          set((s) => ({ items: sortItems([...s.items, tempItem]) }));
          await db.saveItem(tempItem);
        },
        remote: async (changeId) => {
          const newItem = await itemsApi.create(item, changeId);
          await replaceCreated('items.create', tempId, newItem);
          return newItem;
        },
        offline: async () => get().items.find((i) => i.id === tempId) ?? tempItem,
        queue: () => ({ action: 'items.create', data: { item }, tempId }),
        revert: async () => {
          set((s) => ({ items: s.items.filter((i) => i.id !== tempId) }));
          await db.deleteItemLocal(tempId);
        },
      });
    },

    updateItem: (id, item) => {
      // The item as it was before this edit, so the server can keep another
      // phone's newer change to a field this edit did not touch.
      const base = itemBase(get().items.find((i) => i.id === id));
      return mutate({
        remote: async (changeId) => {
          const updated = await itemsApi.update(id, item, changeId, base);
          set((s) => ({ items: sortItems(s.items.map((i) => (i.id === id ? updated : i))) }));
          await db.saveItem(updated);
        },
        offline: async () => {
          const existing = get().items.find((i) => i.id === id);
          const updated = { ...existing, ...item, updated_at: new Date().toISOString() };
          set((s) => ({ items: sortItems(s.items.map((i) => (i.id === id ? updated : i))) }));
          await db.saveItem(updated);
        },
        queue: () => ({ action: 'items.update', data: { id, item, base } }),
      });
    },

    toggleItemCheck: (id, checked) => {
      const previous = get().items.find((i) => i.id === id);
      const at = Date.now();

      return mutate({
        optimistic: async () => {
          set((s) => {
            const item = s.items.find((i) => i.id === id);
            if (!item) return {};
            const toggled = {
              ...item,
              checked: checked ? 1 : 0,
              position_in_list: positionForToggle(s.items, item, checked),
            };
            return { items: sortItems(s.items.map((i) => (i.id === id ? toggled : i))) };
          });

          const updated = get().items.find((i) => i.id === id);
          if (updated) await db.saveItem(updated);
        },
        remote: (changeId) => itemsApi.toggleCheck(id, checked, changeId, at),
        queue: () => ({ action: 'items.toggleCheck', data: { id, checked, at } }),
        revert: async () => {
          if (!previous) return;
          set((s) => ({ items: sortItems(s.items.map((i) => (i.id === id ? previous : i))) }));
          await db.saveItem(previous);
        },
      });
    },

    deleteItem: (id) => {
      const removeLocally = async () => {
        set((s) => ({ items: s.items.filter((i) => i.id !== id) }));
        await db.deleteItemLocal(id);
      };
      return mutate({
        remote: async (changeId) => {
          await itemsApi.delete(id, changeId);
          await removeLocally();
        },
        offline: removeLocally,
        queue: () => ({ action: 'items.delete', data: { id } }),
      });
    },

    reorderItems: (reordered) => {
      const updates = reordered.map((item, i) => ({ id: item.id, position_in_list: i + 1 }));
      const previous = get().items;

      return mutate({
        optimistic: async () => {
          const reorderedIds = new Set(reordered.map((i) => i.id));
          const optimistic = sortItems([
            ...previous.filter((i) => !reorderedIds.has(i.id)),
            ...reordered.map((item, idx) => ({ ...item, position_in_list: idx + 1 })),
          ]);
          set({ items: optimistic });
          await db.saveItems(optimistic);
        },
        remote: async (changeId) => {
          const items = await itemsApi.reorder(updates, changeId);
          set({ items });
          await db.saveItems(items);
        },
        queue: () => ({ action: 'items.reorder', data: { items: updates } }),
        revert: async () => {
          set({ items: previous });
          await db.saveItems(previous);
        },
      });
    },

    deleteCheckedItems: () => {
      const checkedIds = get().items.filter((i) => i.checked).map((i) => i.id);
      const previous = get().items;
      const at = Date.now();

      return mutate({
        optimistic: async () => {
          set((s) => ({ items: s.items.filter((i) => !i.checked) }));
          await db.deleteCheckedItemsLocal();
        },
        // Scope the delete to the ids we actually saw checked, so a replay
        // cannot remove items somebody else checked in the meantime.
        remote: (changeId) => itemsApi.deleteChecked(checkedIds, changeId, at),
        queue: () => ({ action: 'items.deleteChecked', data: { ids: checkedIds, at } }),
        revert: async () => {
          set({ items: previous });
          await db.saveItems(previous);
        },
      });
    },

    // --- Recipes -----------------------------------------------------------

    fetchRecipes: () => fetchCollection('recipes', recipesApi.getAll, db.saveRecipes, db.getRecipes),

    /** Waiting share-sheet imports. Offline, the last list stays as it was. */
    fetchRecipeImports: async () => {
      try {
        set({ recipeImports: (await recipeImportsApi.getAll()) ?? [] });
      } catch {
        // Not worth an error: the banner simply doesn't change.
      }
    },

    /** Throw away a waiting import without saving it. */
    discardRecipeImport: async (id) => {
      const before = get().recipeImports;
      set({ recipeImports: before.filter((r) => r.id !== id) });
      try {
        await recipeImportsApi.remove(id);
      } catch (error) {
        if (!(error?.status === 404)) set({ recipeImports: before, error: 'Could not remove that import. Try again.' });
      }
    },

    createRecipe: (recipe) => {
      const tempId = createTempId();
      return mutate({
        remote: async (changeId) => {
          const newRecipe = await recipesApi.create(recipe, changeId);
          set((s) => ({ recipes: [...s.recipes, newRecipe] }));
          await db.saveRecipe(newRecipe);
          return newRecipe;
        },
        offline: async () => {
          const tempRecipe = { id: tempId, ...recipe, created_at: new Date().toISOString() };
          set((s) => ({ recipes: [...s.recipes, tempRecipe] }));
          await db.saveRecipe(tempRecipe);
          return tempRecipe;
        },
        queue: () => ({ action: 'recipes.create', data: { recipe }, tempId }),
      });
    },

    updateRecipe: (id, recipe) =>
      mutate({
        remote: async (changeId) => {
          const updated = await recipesApi.update(id, recipe, changeId);
          set((s) => ({ recipes: s.recipes.map((r) => (r.id === id ? updated : r)) }));
          await db.saveRecipe(updated);
        },
        offline: async () => {
          const updated = { ...get().recipes.find((r) => r.id === id), ...recipe };
          set((s) => ({ recipes: s.recipes.map((r) => (r.id === id ? updated : r)) }));
          await db.saveRecipe(updated);
        },
        queue: () => ({ action: 'recipes.update', data: { id, recipe } }),
      }),

    deleteRecipe: (id) => {
      const removeLocally = async () => {
        set((s) => ({ recipes: s.recipes.filter((r) => r.id !== id) }));
        await db.deleteRecipeLocal(id);
      };
      return mutate({
        remote: async (changeId) => {
          await recipesApi.delete(id, changeId);
          await removeLocally();
        },
        offline: removeLocally,
        queue: () => ({ action: 'recipes.delete', data: { id } }),
      });
    },

    addRecipeToList: (id) =>
      mutate({
        remote: async (changeId) => {
          const result = await recipesApi.addToList(id, changeId);
          set((s) => ({ items: sortItems([...s.items, ...result.items]) }));
          await Promise.all(result.items.map((item) => db.saveItem(item)));
          return result;
        },
        offline: async () => ({ items: [] }),
        queue: () => ({ action: 'recipes.addToList', data: { id } }),
      }),

    /** Mark/unmark a recipe as a weekly regular (optimistic, offline-queued). */
    toggleRecipeRegular: (id, value) => {
      const isRegular = value ? 1 : 0;
      const previous = get().recipes.find((r) => r.id === id);

      const applyLocally = async (regular) => {
        set((s) => ({
          recipes: s.recipes.map((r) => (r.id === id ? { ...r, is_regular: regular } : r)),
        }));
        const updated = get().recipes.find((r) => r.id === id);
        if (updated) await db.saveRecipe(updated);
      };

      return mutate({
        optimistic: () => applyLocally(isRegular),
        remote: async (changeId) => {
          const updated = await recipesApi.setRegular(id, Boolean(value), changeId);
          set((s) => ({ recipes: s.recipes.map((r) => (r.id === id ? updated : r)) }));
          await db.saveRecipe(updated);
        },
        queue: () => ({ action: 'recipes.setRegular', data: { id, isRegular: Boolean(value) } }),
        revert: async () => {
          if (!previous) return;
          set((s) => ({ recipes: s.recipes.map((r) => (r.id === id ? previous : r)) }));
          await db.saveRecipe(previous);
        },
      });
    },

    // --- Recurring items ---------------------------------------------------

    fetchRecurringItems: () =>
      fetchCollection(
        'recurringItems',
        recurringApi.getAll,
        db.saveRecurringItems,
        db.getRecurringItems
      ),

    createRecurringItem: (recurring) => {
      const tempId = createTempId();
      return mutate({
        remote: async (changeId) => {
          const created = await recurringApi.create(recurring, changeId);
          await putRecurring(created);
          return created;
        },
        offline: async () => {
          const temp = { id: tempId, ...recurring, created_at: new Date().toISOString() };
          await putRecurring(temp);
          return temp;
        },
        queue: () => ({ action: 'recurring.create', data: { recurring }, tempId }),
      });
    },

    updateRecurringItem: (id, recurring) =>
      mutate({
        remote: async (changeId) => {
          const updated = await recurringApi.update(id, recurring, changeId);
          await putRecurring(updated);
        },
        offline: async () => {
          const existing = get().recurringItems.find((r) => r.id === id);
          await putRecurring({ ...existing, ...recurring });
        },
        queue: () => ({ action: 'recurring.update', data: { id, recurring } }),
      }),

    deleteRecurringItem: (id) =>
      mutate({
        remote: async (changeId) => {
          await recurringApi.delete(id, changeId);
          await removeRecurring(id);
        },
        offline: () => removeRecurring(id),
        queue: () => ({ action: 'recurring.delete', data: { id } }),
      }),

    // --- Meal plan ---------------------------------------------------------

    /**
     * Suggestions need the server's plan history, so this is online-only.
     * Offline we surface a friendly message rather than guessing locally.
     */
    fetchMealPlanSuggestions: async (count = 4) => {
      set((s) => ({ mealPlan: { ...s.mealPlan, loading: true, error: null } }));
      try {
        const { suggestions, pool } = await mealPlanApi.getSuggestions(count);
        set({ mealPlan: { suggestions, pool, loading: false, error: null } });
        return { suggestions, pool };
      } catch (error) {
        const message = isOfflineError(error)
          ? 'Dinner suggestions need a connection. Try again once you are back online.'
          : error.message;
        set((s) => ({ mealPlan: { ...s.mealPlan, loading: false, error: message } }));
        throw error;
      }
    },

    confirmMealPlan: (recipeIds, excludedIngredientIds = [], recurringItemIds = []) =>
      mutate({
        remote: async (changeId) => {
          const result = await mealPlanApi.confirm(
            recipeIds,
            excludedIngredientIds,
            recurringItemIds,
            changeId
          );
          set((s) => ({
            items: sortItems([...s.items, ...result.items]),
            recipes: s.recipes.map(
              (r) => result.recipes.find((planned) => planned.id === r.id) ?? r
            ),
          }));
          await Promise.all(result.items.map((item) => db.saveItem(item)));
          await db.saveRecipes(get().recipes);
          return result;
        },
        offline: async () => ({ items: [], itemsAdded: 0, queued: true }),
        queue: () => ({
          action: 'mealplan.confirm',
          data: { recipeIds, excludedIngredientIds, recurringItemIds },
        }),
      }),

    removeRecipeFromList: (id) => {
      const previous = get().items;
      return mutate({
        optimistic: async () => {
          const remaining = previous.filter((i) => i.recipe_id !== id);
          set({ items: remaining });
          await db.saveItems(remaining);
        },
        remote: (changeId) => recipesApi.removeFromList(id, changeId),
        queue: () => ({ action: 'recipes.removeFromList', data: { id } }),
        revert: async () => {
          set({ items: previous });
          await db.saveItems(previous);
        },
      });
    },

    clearError: () => set({ error: null }),
  };
});

export default useStore;
