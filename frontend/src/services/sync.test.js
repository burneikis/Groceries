import 'fake-indexeddb/auto';
import { readFileSync } from 'fs';
import { resolve } from 'path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ApiError, NetworkError, categoriesApi, itemsApi, mealPlanApi, recipesApi, recurringApi } from './api';
import { addToSyncQueue, getSyncQueue } from './db';
import {
  createTempId,
  processQueue,
  queueMutation,
  recordCreated,
  refersToUnsavedRecord,
  startSyncLoop,
} from './sync';

vi.mock('./api', async (importOriginal) => {
  const actual = await importOriginal();
  const stub = (names) => Object.fromEntries(names.map((n) => [n, vi.fn()]));
  return {
    ...actual,
    categoriesApi: stub(['create', 'update', 'delete', 'reorder']),
    itemsApi: stub(['create', 'update', 'toggleCheck', 'delete', 'deleteChecked', 'reorder']),
    recipesApi: stub(['create', 'update', 'delete', 'addToList', 'removeFromList']),
    recurringApi: stub(['create', 'update', 'delete']),
    mealPlanApi: stub(['confirm']),
  };
});

const drainQueue = async () => {
  for (const entry of await getSyncQueue()) {
    const { removeSyncEntry } = await import('./db');
    await removeSyncEntry(entry.id);
  }
};

beforeEach(async () => {
  vi.clearAllMocks();
  await drainQueue();
});

afterEach(() => vi.restoreAllMocks());

describe('registry consistency', () => {
  it('has a replay handler for every action the store enqueues', async () => {
    // Guards the original bug: the store queued 'items.reorder' and
    // 'recipes.removeFromList', but sync.js had no handler and dropped them.
    const source = readFileSync(
      resolve(process.cwd(), 'src/store/useStore.js'),
      'utf-8'
    );
    const enqueued = [...source.matchAll(/action:\s*'([a-z]+\.[A-Za-z]+)'/g)].map((m) => m[1]);

    expect(enqueued.length).toBeGreaterThan(0);

    for (const action of new Set(enqueued)) {
      await expect(queueMutation(action, {})).resolves.not.toThrow();
    }
  });
});

describe('queueMutation', () => {
  it('rejects actions that have no replay handler', async () => {
    await expect(queueMutation('items.explode', {})).rejects.toThrow(/Unknown sync action/);
  });

  it('accepts every action the store can enqueue', async () => {
    const storeActions = [
      'categories.create', 'categories.update', 'categories.delete', 'categories.reorder',
      'items.create', 'items.update', 'items.toggleCheck', 'items.delete',
      'items.deleteChecked', 'items.reorder',
      'recipes.create', 'recipes.update', 'recipes.delete',
      'recipes.addToList', 'recipes.removeFromList',
    ];
    for (const action of storeActions) {
      await expect(queueMutation(action, {})).resolves.not.toThrow();
    }
    expect(await getSyncQueue()).toHaveLength(storeActions.length);
  });
});

describe('processQueue', () => {
  it('replays entries in order and clears the queue', async () => {
    const calls = [];
    itemsApi.create.mockImplementation(async (item) => {
      calls.push(item.name);
      return { id: calls.length, ...item };
    });

    await queueMutation('items.create', { item: { name: 'a' } }, createTempId());
    await queueMutation('items.create', { item: { name: 'b' } }, createTempId());

    const result = await processQueue();

    expect(calls).toEqual(['a', 'b']);
    expect(result).toMatchObject({ synced: 2, failed: 0, remaining: 0 });
    expect(await getSyncQueue()).toHaveLength(0);
  });

  it('passes a changeId so the originating client can suppress its own echo', async () => {
    itemsApi.delete.mockResolvedValue(null);
    const tracked = [];

    await queueMutation('items.delete', { id: 7 });
    await processQueue((id) => tracked.push(id));

    expect(tracked).toHaveLength(1);
    expect(itemsApi.delete).toHaveBeenCalledWith(7, tracked[0]);
  });

  it('stops at a network failure and keeps that entry and the ones after it', async () => {
    itemsApi.delete.mockResolvedValueOnce(null).mockRejectedValueOnce(new NetworkError());
    itemsApi.toggleCheck.mockResolvedValue({});

    await queueMutation('items.delete', { id: 1 });
    await queueMutation('items.delete', { id: 2 });
    await queueMutation('items.toggleCheck', { id: 3, checked: true });

    const result = await processQueue();

    expect(result.synced).toBe(1);
    expect(itemsApi.toggleCheck).not.toHaveBeenCalled(); // ordering preserved
    expect(await getSyncQueue()).toHaveLength(2);
  });

  it('drops entries the server permanently rejects', async () => {
    itemsApi.delete.mockRejectedValue(new ApiError(404, 'Item not found'));
    vi.spyOn(console, 'warn').mockImplementation(() => {});

    await queueMutation('items.delete', { id: 99 });
    const result = await processQueue();

    expect(result).toMatchObject({ synced: 0, failed: 1, remaining: 0 });
  });

  it('retries transient server errors instead of discarding the change', async () => {
    itemsApi.delete.mockRejectedValue(new ApiError(500, 'boom'));

    await queueMutation('items.delete', { id: 5 });
    await processQueue();

    const [entry] = await getSyncQueue();
    expect(entry.retries).toBe(1); // still queued, will be retried

    for (let i = 0; i < 4; i++) await processQueue();
    expect(await getSyncQueue()).toHaveLength(0); // given up after MAX_RETRIES
  });

  it('remaps a temporary id onto the real one for later entries', async () => {
    const tempId = createTempId();
    itemsApi.create.mockResolvedValue({ id: 42, name: 'Milk' });
    itemsApi.update.mockResolvedValue({});
    itemsApi.delete.mockResolvedValue(null);

    await queueMutation('items.create', { item: { name: 'Milk' } }, tempId);
    await queueMutation('items.update', { id: tempId, item: { name: 'Oat milk' } });
    await queueMutation('items.delete', { id: tempId });

    const result = await processQueue();

    expect(itemsApi.update).toHaveBeenCalledWith(42, { name: 'Oat milk' }, expect.any(String), undefined);
    expect(itemsApi.delete).toHaveBeenCalledWith(42, expect.any(String));
    expect(result.synced).toBe(3);
  });

  it('remaps temporary ids nested in arrays', async () => {
    const tempCategory = createTempId();
    categoriesApi.create.mockResolvedValue({ id: 7, name: 'Snacks' });
    categoriesApi.reorder.mockResolvedValue([]);
    itemsApi.deleteChecked.mockResolvedValue({});

    await queueMutation('categories.create', { name: 'Snacks' }, tempCategory);
    await queueMutation('categories.reorder', {
      categories: [{ id: 1, sort_order: 1 }, { id: tempCategory, sort_order: 2 }],
    });

    await processQueue();

    expect(categoriesApi.reorder).toHaveBeenCalledWith(
      [{ id: 1, sort_order: 1 }, { id: 7, sort_order: 2 }],
      expect.any(String)
    );
  });

  it('scopes deleteChecked to the ids the client actually saw checked', async () => {
    itemsApi.deleteChecked.mockResolvedValue({});

    await queueMutation('items.deleteChecked', { ids: [1, 2, 3] });
    await processQueue();

    expect(itemsApi.deleteChecked).toHaveBeenCalledWith([1, 2, 3], expect.any(String), undefined);
  });

  it('drops entries whose temporary id was never resolved', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    itemsApi.update.mockResolvedValue({});

    await queueMutation('items.update', { id: createTempId(), item: { name: 'orphan' } });
    const result = await processQueue();

    expect(itemsApi.update).not.toHaveBeenCalled();
    expect(result).toMatchObject({ failed: 1, remaining: 0 });
  });

  it('replays recipe reordering and removal actions that previously had no handler', async () => {
    itemsApi.reorder.mockResolvedValue([]);
    recipesApi.removeFromList.mockResolvedValue({});

    await queueMutation('items.reorder', { items: [{ id: 1, position_in_list: 1 }] });
    await queueMutation('recipes.removeFromList', { id: 3 });

    const result = await processQueue();

    expect(itemsApi.reorder).toHaveBeenCalled();
    expect(recipesApi.removeFromList).toHaveBeenCalledWith(3, expect.any(String));
    expect(result.synced).toBe(2);
  });
});

describe('recurring items', () => {
  it('remaps an offline-created recurring item into a queued meal plan', async () => {
    const tempId = createTempId();
    await queueMutation('recurring.create', { recurring: { name: 'Milk' } }, tempId);
    await queueMutation('mealplan.confirm', {
      recipeIds: [1],
      excludedIngredientIds: [],
      recurringItemIds: [tempId],
    });
    recurringApi.create.mockResolvedValue({ id: 42, name: 'Milk' });
    mealPlanApi.confirm.mockResolvedValue({ items: [] });

    const result = await processQueue();

    expect(result).toMatchObject({ synced: 2, failed: 0 });
    expect(mealPlanApi.confirm).toHaveBeenCalledWith([1], [], [42], expect.any(String));
  });

  it('replays an older queued meal plan that has no recurring ids', async () => {
    await queueMutation('mealplan.confirm', { recipeIds: [1], excludedIngredientIds: [] });
    mealPlanApi.confirm.mockResolvedValue({ items: [] });

    await processQueue();

    expect(mealPlanApi.confirm).toHaveBeenCalledWith([1], [], [], expect.any(String));
  });
});

describe('a patchy connection', () => {
  it('sends a queued change with the changeId it was queued with, on every try', async () => {
    itemsApi.toggleCheck
      .mockRejectedValueOnce(new NetworkError(null, 'timeout'))
      .mockResolvedValueOnce({});

    await queueMutation('items.toggleCheck', { id: 3, checked: true, at: 1234 }, undefined, 'tick-1');
    await processQueue();
    await processQueue();

    // Same id both times: if the first try did reach the server, the server
    // knows the second is a retry and does not apply it twice.
    expect(itemsApi.toggleCheck.mock.calls.map((c) => c[2])).toEqual(['tick-1', 'tick-1']);
    // The tick keeps the time it was made, however late it is sent.
    expect(itemsApi.toggleCheck.mock.calls.map((c) => c[3])).toEqual([1234, 1234]);
  });

  it('gives an entry queued by an older version an id, and keeps it for retries', async () => {
    itemsApi.delete.mockRejectedValueOnce(new NetworkError()).mockResolvedValueOnce(null);
    await addToSyncQueue({ action: 'items.delete', data: { id: 4 } }); // no changeId

    await processQueue();
    const [stored] = await getSyncQueue();
    expect(stored.changeId).toEqual(expect.any(String));

    await processQueue();
    expect(itemsApi.delete.mock.calls[1][1]).toBe(stored.changeId);
  });

  it('keeps a placeholder\'s real id when the signal drops halfway through', async () => {
    // Offline: add Bread, then tick it. Back in range: the add goes through,
    // then the signal drops before the tick is sent.
    const tempId = createTempId();
    itemsApi.create.mockResolvedValue({ id: 55, name: 'Bread' });
    itemsApi.toggleCheck.mockRejectedValueOnce(new NetworkError()).mockResolvedValueOnce({});

    await queueMutation('items.create', { item: { name: 'Bread' } }, tempId);
    await queueMutation('items.toggleCheck', { id: tempId, checked: true });

    const first = await processQueue();
    expect(first).toMatchObject({ synced: 1, remaining: 1 });

    // The saved tick already points at the real item...
    const [waiting] = await getSyncQueue();
    expect(waiting.data.id).toBe(55);

    // ...so it is sent, not dropped as an orphan, on the next try.
    const second = await processQueue();
    expect(second).toMatchObject({ synced: 1, failed: 0, remaining: 0 });
    expect(itemsApi.toggleCheck).toHaveBeenLastCalledWith(55, true, expect.any(String), undefined);
  });

  it('keeps an item whose new aisle could not be saved, without the aisle', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const tempAisle = createTempId();
    categoriesApi.create.mockRejectedValue(new ApiError(409, 'That name already exists'));
    itemsApi.create.mockResolvedValue({ id: 9 });

    await queueMutation('categories.create', { name: 'Snacks' }, tempAisle);
    await queueMutation('items.create', { item: { name: 'Crisps', category_id: tempAisle } }, createTempId());

    const result = await processQueue();

    expect(itemsApi.create).toHaveBeenCalledWith({ name: 'Crisps', category_id: null }, expect.any(String));
    expect(result).toMatchObject({ synced: 1, failed: 1 });
    expect(result.dropped).toEqual([{ action: 'categories.create', reason: 'That name already exists' }]);
  });

  it('also sends a change queued while a send was already running', async () => {
    let release;
    itemsApi.delete.mockImplementationOnce(() => new Promise((r) => { release = r; }));
    itemsApi.toggleCheck.mockResolvedValue({});

    await queueMutation('items.delete', { id: 1 });
    const first = processQueue();
    await vi.waitFor(() => expect(release).toBeTypeOf('function'));

    await queueMutation('items.toggleCheck', { id: 2, checked: true });
    const second = processQueue(); // joins the running one
    release(null);

    const result = await first;
    expect(await second).toBe(result);
    expect(itemsApi.toggleCheck).toHaveBeenCalledWith(2, true, expect.any(String), undefined);
    expect(result.remaining).toBe(0);
  });

  it('points changes queued after an add at the real id once the add is saved', async () => {
    const tempId = createTempId();
    await queueMutation('items.toggleCheck', { id: tempId, checked: true });
    expect(refersToUnsavedRecord('items.toggleCheck', { id: tempId })).toBe(true);

    await recordCreated(tempId, 77);

    const [entry] = await getSyncQueue();
    expect(entry.data.id).toBe(77);
    expect(refersToUnsavedRecord('items.toggleCheck', { id: tempId })).toBe(false);

    // A change queued later is translated as it goes in.
    await queueMutation('items.delete', { id: tempId });
    expect((await getSyncQueue())[1].data.id).toBe(77);
  });

  it('does not mistake a negative list position for a placeholder id', async () => {
    itemsApi.reorder.mockResolvedValue([]);
    await queueMutation('items.reorder', { items: [{ id: 1, position_in_list: -1 }] });
    expect(await processQueue()).toMatchObject({ synced: 1, failed: 0 });
  });

  it('carries the pre-edit copy of an item along with a queued edit', async () => {
    itemsApi.update.mockResolvedValue({});
    const base = { name: 'Milk', amount: '1' };
    await queueMutation('items.update', { id: 1, item: { name: 'Milk', amount: '2' }, base });
    await processQueue();
    expect(itemsApi.update).toHaveBeenCalledWith(1, { name: 'Milk', amount: '2' }, expect.any(String), base);
  });
});

describe('startSyncLoop', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('keeps retrying, waiting longer each time, while changes are waiting', async () => {
    vi.spyOn(Math, 'random').mockReturnValue(0.5); // no jitter
    const flush = vi.fn().mockResolvedValue({ remaining: 1 });
    const loop = startSyncLoop(flush);

    await loop.kick();
    expect(flush).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(2000);
    expect(flush).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(4000);
    expect(flush).toHaveBeenCalledTimes(3);
    await vi.advanceTimersByTimeAsync(8000);
    expect(flush).toHaveBeenCalledTimes(4);

    loop.stop();
  });

  it('stops retrying once the queue is empty', async () => {
    const flush = vi.fn().mockResolvedValueOnce({ remaining: 1 }).mockResolvedValue({ remaining: 0 });
    const loop = startSyncLoop(flush);

    await loop.kick();
    await vi.advanceTimersByTimeAsync(5000);
    await vi.advanceTimersByTimeAsync(120000);

    expect(flush).toHaveBeenCalledTimes(2);
    loop.stop();
  });

  it('tries at once when the phone comes online or the app comes to the front', async () => {
    const flush = vi.fn().mockResolvedValue({ remaining: 0 });
    const loop = startSyncLoop(flush);

    window.dispatchEvent(new Event('online'));
    document.dispatchEvent(new Event('visibilitychange'));
    window.dispatchEvent(new Event('pageshow'));
    await vi.advanceTimersByTimeAsync(0);

    expect(flush).toHaveBeenCalledTimes(3);
    loop.stop();

    window.dispatchEvent(new Event('online'));
    expect(flush).toHaveBeenCalledTimes(3);
  });

  it('survives a flush that throws and tries again later', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const flush = vi.fn().mockRejectedValueOnce(new Error('IDB gone')).mockResolvedValue({ remaining: 0 });
    const loop = startSyncLoop(flush);

    await loop.kick();
    await vi.advanceTimersByTimeAsync(3000);

    expect(flush).toHaveBeenCalledTimes(2);
    loop.stop();
  });

  it('waits after a failed send instead of retrying straight away', async () => {
    const flush = vi.fn().mockResolvedValue({ remaining: 0 });
    const loop = startSyncLoop(flush);

    loop.retryLater();
    await vi.advanceTimersByTimeAsync(100);
    expect(flush).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(3000);
    expect(flush).toHaveBeenCalledTimes(1);
    loop.stop();
  });
});
