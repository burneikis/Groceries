import { openDB } from 'idb';

const DB_NAME = 'groceries';
const DB_VERSION = 2;

let dbPromise;

function getDB() {
  if (!dbPromise) {
    dbPromise = openDB(DB_NAME, DB_VERSION, {
      upgrade(db) {
        if (!db.objectStoreNames.contains('categories')) {
          db.createObjectStore('categories', { keyPath: 'id' });
        }
        if (!db.objectStoreNames.contains('items')) {
          db.createObjectStore('items', { keyPath: 'id' });
        }
        if (!db.objectStoreNames.contains('recipes')) {
          db.createObjectStore('recipes', { keyPath: 'id' });
        }
        if (!db.objectStoreNames.contains('recurring')) {
          db.createObjectStore('recurring', { keyPath: 'id' });
        }
        if (!db.objectStoreNames.contains('syncQueue')) {
          db.createObjectStore('syncQueue', { keyPath: 'id', autoIncrement: true });
        }
      },
      // iOS can close the database under a suspended app. Forget the dead
      // connection so the next call opens a fresh one.
      terminated() {
        dbPromise = undefined;
      },
    }).catch((error) => {
      dbPromise = undefined;
      throw error;
    });
  }
  return dbPromise;
}

/**
 * Errors that mean the connection itself is gone, not that the request was
 * wrong. Safari reports "Connection to Indexed Database server lost" after
 * an installed app has sat in the background; every later call on that
 * connection fails the same way until a new one is opened.
 */
function isLostConnection(error) {
  return (
    ['InvalidStateError', 'UnknownError'].includes(error?.name) ||
    /connection.*(lost|clos)|database.*clos/i.test(error?.message ?? '')
  );
}

/**
 * Run `fn` with the database, reopening it once if the connection was lost.
 * @template T
 * @param {(db: import('idb').IDBPDatabase) => Promise<T>} fn
 * @returns {Promise<T>}
 */
async function withDB(fn) {
  try {
    return await fn(await getDB());
  } catch (error) {
    if (!isLostConnection(error)) throw error;
    console.warn('[DB] Connection lost, reopening:', error);
    try {
      (await dbPromise)?.close();
    } catch {
      // Already closed.
    }
    dbPromise = undefined;
    return fn(await getDB());
  }
}

/** Test hook: the current connection. */
export const getDBForTests = getDB;

// Categories
export async function getCategories() {
  return withDB(async (db) => {
    const categories = await db.getAll('categories');
    return categories.sort((a, b) => a.sort_order - b.sort_order);
  });
}

export async function saveCategories(categories) {
  return withDB(async (db) => {
    const tx = db.transaction('categories', 'readwrite');
    await tx.store.clear();
    for (const cat of categories) {
      await tx.store.put(cat);
    }
    await tx.done;
  });
}

// Items
export async function getItems() {
  return withDB(async (db) => {
    return db.getAll('items');
  });
}

export async function saveItems(items) {
  return withDB(async (db) => {
    const tx = db.transaction('items', 'readwrite');
    await tx.store.clear();
    for (const item of items) {
      await tx.store.put(item);
    }
    await tx.done;
  });
}

export async function saveItem(item) {
  return withDB(async (db) => {
    await db.put('items', item);
  });
}

export async function deleteItemLocal(id) {
  return withDB(async (db) => {
    await db.delete('items', id);
  });
}

export async function deleteCheckedItemsLocal() {
  return withDB(async (db) => {
    const tx = db.transaction('items', 'readwrite');
    const items = await tx.store.getAll();
    for (const item of items) {
      if (item.checked) {
        await tx.store.delete(item.id);
      }
    }
    await tx.done;
  });
}

// Recipes
export async function getRecipes() {
  return withDB(async (db) => {
    return db.getAll('recipes');
  });
}

export async function saveRecipes(recipes) {
  return withDB(async (db) => {
    const tx = db.transaction('recipes', 'readwrite');
    await tx.store.clear();
    for (const recipe of recipes) {
      await tx.store.put(recipe);
    }
    await tx.done;
  });
}

export async function saveRecipe(recipe) {
  return withDB(async (db) => {
    await db.put('recipes', recipe);
  });
}

export async function deleteRecipeLocal(id) {
  return withDB(async (db) => {
    await db.delete('recipes', id);
  });
}

// Recurring items
export async function getRecurringItems() {
  return withDB(async (db) => {
    return db.getAll('recurring');
  });
}

export async function saveRecurringItems(recurringItems) {
  return withDB(async (db) => {
    const tx = db.transaction('recurring', 'readwrite');
    await tx.store.clear();
    for (const recurring of recurringItems) {
      await tx.store.put(recurring);
    }
    await tx.done;
  });
}

export async function saveRecurringItem(recurring) {
  return withDB(async (db) => {
    await db.put('recurring', recurring);
  });
}

export async function deleteRecurringItemLocal(id) {
  return withDB(async (db) => {
    await db.delete('recurring', id);
  });
}

// Sync Queue
// Entries are replayed in insertion order (autoIncrement key) once back online.
export async function addToSyncQueue(entry) {
  return withDB(async (db) => {
    return db.add('syncQueue', {
      ...entry,
      retries: 0,
      timestamp: Date.now(),
    });
  });
}

export async function getSyncQueue() {
  return withDB(async (db) => {
    return db.getAll('syncQueue');
  });
}

/** Persist changes to a queued entry (retry counter, remapped ids). */
export async function updateSyncEntry(entry) {
  return withDB(async (db) => {
    await db.put('syncQueue', entry);
  });
}

export async function countSyncQueue() {
  return withDB(async (db) => {
    return db.count('syncQueue');
  });
}

export async function clearSyncQueue() {
  return withDB(async (db) => {
    const tx = db.transaction('syncQueue', 'readwrite');
    await tx.store.clear();
    await tx.done;
  });
}

export async function removeSyncEntry(id) {
  return withDB(async (db) => {
    await db.delete('syncQueue', id);
  });
}
