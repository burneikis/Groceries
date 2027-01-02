import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ApiError, NetworkError } from '../services/api';

vi.mock('../services/api', async (importOriginal) => {
  const actual = await importOriginal();
  const stub = (names) => Object.fromEntries(names.map((n) => [n, vi.fn()]));
  return {
    ...actual,
    categoriesApi: stub(['getAll', 'create', 'update', 'delete', 'reorder']),
    itemsApi: stub([
      'getAll', 'create', 'update', 'toggleCheck', 'delete', 'deleteChecked', 'reorder',
    ]),
    recipesApi: stub([
      'getAll', 'create', 'update', 'delete', 'addToList', 'removeFromList', 'setRegular',
    ]),
    mealPlanApi: stub(['getSuggestions', 'confirm']),
    recurringApi: stub(['getAll', 'create', 'update', 'delete']),
  };
});

let useStore;
let categoriesApi;
let itemsApi;
let recipesApi;
let mealPlanApi;
let recurringApi;
let db;

/** Fresh store + IndexedDB for every test. */
beforeEach(async () => {
  global.indexedDB = new IDBFactory();
  vi.resetModules();
  vi.clearAllMocks();

  ({ categoriesApi, itemsApi, recipesApi, mealPlanApi, recurringApi } = await import('../services/api'));
  db = await import('../services/db');
  useStore = (await import('./useStore')).default;

  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const state = () => useStore.getState();
const offline = () => new NetworkError(new TypeError('Failed to fetch'));

describe('fetching', () => {
  it('loads items from the server and caches them', async () => {
    itemsApi.getAll.mockResolvedValue([{ id: 1, name: 'Milk' }]);

    await state().fetchItems();

    expect(state().items).toEqual([{ id: 1, name: 'Milk' }]);
    expect(await db.getItems()).toHaveLength(1);
  });

  it('falls back to the cache when offline', async () => {
    await db.saveItems([{ id: 1, name: 'Cached' }]);
    itemsApi.getAll.mockRejectedValue(offline());

    await state().fetchItems();

    expect(state().items).toEqual([{ id: 1, name: 'Cached' }]);
    expect(state().error).toBeNull(); // offline is not an error state
  });

  it('surfaces a real server error instead of silently using the cache', async () => {
    itemsApi.getAll.mockRejectedValue(new ApiError(500, 'Internal server error'));

    await state().fetchItems();

    expect(state().error).toBe('Internal server error');
  });

  it('clears the loading flag on both success and failure', async () => {
    itemsApi.getAll.mockResolvedValue([]);
    await state().fetchItems();
    expect(state().loading.items).toBe(false);

    itemsApi.getAll.mockRejectedValue(offline());
    await state().fetchItems();
    expect(state().loading.items).toBe(false);
  });

  it('loads categories and recipes the same way', async () => {
    categoriesApi.getAll.mockResolvedValue([{ id: 1, name: 'Dairy', sort_order: 1 }]);
    recipesApi.getAll.mockResolvedValue([{ id: 1, name: 'Pancakes' }]);

    await state().fetchCategories();
    await state().fetchRecipes();

    expect(state().categories).toHaveLength(1);
    expect(state().recipes).toHaveLength(1);
  });
});

describe('creating items', () => {
  it('adds the server-returned item to the list', async () => {
    itemsApi.create.mockResolvedValue({ id: 1, name: 'Milk', checked: 0 });

    const created = await state().createItem({ name: 'Milk' });

    expect(created.id).toBe(1);
    expect(state().items).toHaveLength(1);
  });

  it('sends a changeId so the SSE echo can be ignored', async () => {
    itemsApi.create.mockResolvedValue({ id: 1, name: 'Milk' });

    await state().createItem({ name: 'Milk' });

    const changeId = itemsApi.create.mock.calls[0][1];
    expect(changeId).toBeTypeOf('string');
    expect(state().ownChangeIds.has(changeId)).toBe(true);
  });

  it('creates a placeholder item and queues the mutation when offline', async () => {
    itemsApi.create.mockRejectedValue(offline());

    const created = await state().createItem({ name: 'Milk' });

    expect(created.id).toBeLessThan(0); // temporary id
    expect(state().items).toHaveLength(1);

    const queue = await db.getSyncQueue();
    expect(queue).toHaveLength(1);
    expect(queue[0]).toMatchObject({ action: 'items.create', tempId: created.id });
  });

  it('updates the pending badge when a mutation is queued', async () => {
    itemsApi.create.mockRejectedValue(offline());

    await state().createItem({ name: 'Milk' });

    expect(state().pendingSyncs).toBe(1);
  });

  it('rethrows a genuine server error rather than queueing it', async () => {
    itemsApi.create.mockRejectedValue(new ApiError(400, 'Item name is required'));

    await expect(state().createItem({ name: '' })).rejects.toThrow('Item name is required');
    expect(await db.getSyncQueue()).toHaveLength(0);
  });
});

describe('toggling an item', () => {
  beforeEach(async () => {
    await state().fetchItems.call(null); // no-op guard
    useStore.setState({
      items: [
        { id: 1, name: 'Milk', checked: 0, category_id: 1, position_in_list: 1 },
        { id: 2, name: 'Bread', checked: 0, category_id: 1, position_in_list: 2 },
      ],
    });
  });

  it('updates the UI immediately, before the server responds', async () => {
    let resolve;
    itemsApi.toggleCheck.mockReturnValue(new Promise((r) => { resolve = r; }));

    const pending = state().toggleItemCheck(1, true);
    await Promise.resolve();

    expect(state().items.find((i) => i.id === 1).checked).toBe(1);

    resolve({});
    await pending;
  });

  it('reorders optimistically to match where the server will put it', async () => {
    itemsApi.toggleCheck.mockResolvedValue({});

    await state().toggleItemCheck(1, true);

    const item = state().items.find((i) => i.id === 1);
    expect(item.position_in_list).toBe(-1); // top of the empty checked group
    expect(state().items[state().items.length - 1].id).toBe(1); // sorted last
  });

  it('reverts the optimistic change when the server rejects it', async () => {
    itemsApi.toggleCheck.mockRejectedValue(new ApiError(404, 'Item not found'));

    await expect(state().toggleItemCheck(1, true)).rejects.toThrow();

    expect(state().items.find((i) => i.id === 1).checked).toBe(0);
  });

  it('keeps the optimistic change and queues it when offline', async () => {
    itemsApi.toggleCheck.mockRejectedValue(offline());

    await state().toggleItemCheck(1, true);

    expect(state().items.find((i) => i.id === 1).checked).toBe(1);
    expect((await db.getSyncQueue())[0]).toMatchObject({
      action: 'items.toggleCheck',
      data: { id: 1, checked: true, at: expect.any(Number) },
    });
  });
});

describe('updating and deleting a single item', () => {
  beforeEach(() => {
    useStore.setState({
      items: [{ id: 1, name: 'Milk', checked: 0, category_id: 1, position_in_list: 1 }],
    });
  });

  it('replaces the item with the server response', async () => {
    itemsApi.update.mockResolvedValue({ id: 1, name: 'Oat milk', checked: 0 });

    await state().updateItem(1, { name: 'Oat milk' });

    expect(state().items[0].name).toBe('Oat milk');
  });

  it('applies the edit locally and queues it when offline', async () => {
    itemsApi.update.mockRejectedValue(offline());

    await state().updateItem(1, { name: 'Oat milk' });

    expect(state().items[0].name).toBe('Oat milk');
    expect(state().items[0].category_id).toBe(1); // untouched fields survive
    expect((await db.getSyncQueue())[0]).toMatchObject({
      action: 'items.update',
      data: { id: 1, item: { name: 'Oat milk' } },
    });
  });

  it('removes the item once the server confirms', async () => {
    itemsApi.delete.mockResolvedValue(null);

    await state().deleteItem(1);

    expect(state().items).toHaveLength(0);
    expect(await db.getItems()).toHaveLength(0);
  });

  it('removes it locally and queues the delete when offline', async () => {
    itemsApi.delete.mockRejectedValue(offline());

    await state().deleteItem(1);

    expect(state().items).toHaveLength(0);
    expect((await db.getSyncQueue())[0]).toMatchObject({
      action: 'items.delete',
      data: { id: 1 },
    });
  });

  it('keeps the item when the server rejects the delete', async () => {
    itemsApi.delete.mockRejectedValue(new ApiError(500, 'boom'));

    await expect(state().deleteItem(1)).rejects.toThrow();

    expect(state().items).toHaveLength(1);
  });
});

describe('updating and deleting recipes', () => {
  beforeEach(() => {
    useStore.setState({ recipes: [{ id: 1, name: 'Pancakes', ingredients: [] }] });
  });

  it('replaces the recipe with the server response', async () => {
    recipesApi.update.mockResolvedValue({ id: 1, name: 'Crepes', ingredients: [] });

    await state().updateRecipe(1, { name: 'Crepes', ingredients: [] });

    expect(state().recipes[0].name).toBe('Crepes');
  });

  it('applies the edit locally and queues it when offline', async () => {
    recipesApi.update.mockRejectedValue(offline());

    await state().updateRecipe(1, { name: 'Crepes', ingredients: [] });

    expect(state().recipes[0].name).toBe('Crepes');
    expect((await db.getSyncQueue())[0].action).toBe('recipes.update');
  });

  it('deletes a recipe and queues the delete when offline', async () => {
    recipesApi.delete.mockResolvedValue(null);
    await state().deleteRecipe(1);
    expect(state().recipes).toHaveLength(0);

    useStore.setState({ recipes: [{ id: 2, name: 'Curry' }] });
    recipesApi.delete.mockRejectedValue(offline());
    await state().deleteRecipe(2);

    expect(state().recipes).toHaveLength(0);
    expect((await db.getSyncQueue())[0]).toMatchObject({
      action: 'recipes.delete',
      data: { id: 2 },
    });
  });
});

describe('categories offline edits', () => {
  beforeEach(() => {
    useStore.setState({ categories: [{ id: 1, name: 'Dairy', sort_order: 1 }] });
  });

  it('renames locally and queues the change when offline', async () => {
    categoriesApi.update.mockRejectedValue(offline());

    await state().updateCategory(1, 'Dairy & Eggs');

    expect(state().categories[0].name).toBe('Dairy & Eggs');
    expect((await db.getSyncQueue())[0]).toMatchObject({
      action: 'categories.update',
      data: { id: 1, name: 'Dairy & Eggs' },
    });
  });

  it('deletes locally and queues the change when offline', async () => {
    categoriesApi.delete.mockRejectedValue(offline());

    await state().deleteCategory(1);

    expect(state().categories).toHaveLength(0);
    expect((await db.getSyncQueue())[0]).toMatchObject({
      action: 'categories.delete',
      data: { id: 1 },
    });
  });

  it('reverts a failed category reorder', async () => {
    useStore.setState({
      categories: [{ id: 1, name: 'A', sort_order: 1 }, { id: 2, name: 'B', sort_order: 2 }],
    });
    categoriesApi.reorder.mockRejectedValue(new ApiError(500, 'boom'));

    await expect(
      state().reorderCategories([
        { id: 2, name: 'B', sort_order: 2 },
        { id: 1, name: 'A', sort_order: 1 },
      ])
    ).rejects.toThrow();

    expect(state().categories.map((c) => c.id)).toEqual([1, 2]);
  });
});

describe('deleting checked items', () => {
  beforeEach(() => {
    useStore.setState({
      items: [
        { id: 1, name: 'Milk', checked: 1 },
        { id: 2, name: 'Bread', checked: 0 },
        { id: 3, name: 'Eggs', checked: 1 },
      ],
    });
  });

  it('removes checked items and scopes the request to their ids', async () => {
    itemsApi.deleteChecked.mockResolvedValue({});

    await state().deleteCheckedItems();

    expect(state().items.map((i) => i.id)).toEqual([2]);
    expect(itemsApi.deleteChecked).toHaveBeenCalledWith([1, 3], expect.any(String), expect.any(Number));
  });

  it('queues the same scoped id list when offline', async () => {
    itemsApi.deleteChecked.mockRejectedValue(offline());

    await state().deleteCheckedItems();

    expect((await db.getSyncQueue())[0]).toMatchObject({
      action: 'items.deleteChecked',
      data: { ids: [1, 3], at: expect.any(Number) },
    });
  });

  it('restores the list if the server rejects the delete', async () => {
    itemsApi.deleteChecked.mockRejectedValue(new ApiError(500, 'boom'));

    await expect(state().deleteCheckedItems()).rejects.toThrow();

    expect(state().items).toHaveLength(3);
  });
});

describe('reordering', () => {
  it('applies the new order optimistically and reverts on failure', async () => {
    useStore.setState({
      items: [
        { id: 1, name: 'a', position_in_list: 1, checked: 0 },
        { id: 2, name: 'b', position_in_list: 2, checked: 0 },
      ],
    });
    itemsApi.reorder.mockRejectedValue(new ApiError(500, 'boom'));

    const reordered = [
      { id: 2, name: 'b', position_in_list: 2, checked: 0 },
      { id: 1, name: 'a', position_in_list: 1, checked: 0 },
    ];
    await expect(state().reorderItems(reordered)).rejects.toThrow();

    expect(state().items.map((i) => i.id)).toEqual([1, 2]); // reverted
  });

  it('queues a reorder made while offline', async () => {
    useStore.setState({ items: [{ id: 1, name: 'a', position_in_list: 1, checked: 0 }] });
    itemsApi.reorder.mockRejectedValue(offline());

    await state().reorderItems([{ id: 1, name: 'a', position_in_list: 1, checked: 0 }]);

    expect((await db.getSyncQueue())[0].action).toBe('items.reorder');
  });

  it('reorders categories optimistically', async () => {
    useStore.setState({
      categories: [{ id: 1, name: 'A', sort_order: 1 }, { id: 2, name: 'B', sort_order: 2 }],
    });
    categoriesApi.reorder.mockResolvedValue([
      { id: 2, name: 'B', sort_order: 1 },
      { id: 1, name: 'A', sort_order: 2 },
    ]);

    await state().reorderCategories([
      { id: 2, name: 'B', sort_order: 2 },
      { id: 1, name: 'A', sort_order: 1 },
    ]);

    expect(state().categories.map((c) => c.id)).toEqual([2, 1]);
  });
});

describe('recipes', () => {
  it('adds returned items to the list when a recipe is added', async () => {
    recipesApi.addToList.mockResolvedValue({
      items: [{ id: 10, name: 'Flour', recipe_id: 1 }, { id: 11, name: 'Eggs', recipe_id: 1 }],
    });

    await state().addRecipeToList(1);

    expect(state().items).toHaveLength(2);
  });

  it('removes a recipe\'s items optimistically', async () => {
    useStore.setState({
      items: [
        { id: 1, name: 'Flour', recipe_id: 7 },
        { id: 2, name: 'Manual', recipe_id: null },
      ],
    });
    recipesApi.removeFromList.mockResolvedValue({});

    await state().removeRecipeFromList(7);

    expect(state().items.map((i) => i.id)).toEqual([2]);
  });

  it('queues recipe removal when offline', async () => {
    useStore.setState({ items: [{ id: 1, recipe_id: 7 }] });
    recipesApi.removeFromList.mockRejectedValue(offline());

    await state().removeRecipeFromList(7);

    expect((await db.getSyncQueue())[0]).toMatchObject({
      action: 'recipes.removeFromList',
      data: { id: 7 },
    });
  });

  it('toggles the regular flag optimistically', async () => {
    useStore.setState({ recipes: [{ id: 7, name: 'Chilli', is_regular: 0 }] });
    recipesApi.setRegular.mockResolvedValue({ id: 7, name: 'Chilli', is_regular: 1 });

    await state().toggleRecipeRegular(7, true);

    expect(recipesApi.setRegular).toHaveBeenCalledWith(7, true, expect.any(String));
    expect(state().recipes[0].is_regular).toBe(1);
  });

  it('reverts the regular flag when the server rejects it', async () => {
    useStore.setState({ recipes: [{ id: 7, name: 'Chilli', is_regular: 0 }] });
    recipesApi.setRegular.mockRejectedValue(new ApiError(404, 'Recipe not found'));

    await expect(state().toggleRecipeRegular(7, true)).rejects.toThrow('Recipe not found');
    expect(state().recipes[0].is_regular).toBe(0);
  });

  it('queues the regular flag when offline', async () => {
    useStore.setState({ recipes: [{ id: 7, name: 'Chilli', is_regular: 0 }] });
    recipesApi.setRegular.mockRejectedValue(offline());

    await state().toggleRecipeRegular(7, true);

    expect(state().recipes[0].is_regular).toBe(1);
    expect((await db.getSyncQueue())[0]).toMatchObject({
      action: 'recipes.setRegular',
      data: { id: 7, isRegular: true },
    });
  });

  it('creates a placeholder recipe offline', async () => {
    recipesApi.create.mockRejectedValue(offline());

    const recipe = await state().createRecipe({ name: 'Pancakes', ingredients: [] });

    expect(recipe.id).toBeLessThan(0);
    expect((await db.getSyncQueue())[0].action).toBe('recipes.create');
  });
});

describe('meal plan', () => {
  it('stores suggestions and the pool', async () => {
    mealPlanApi.getSuggestions.mockResolvedValue({ suggestions: [{ id: 1 }], pool: [{ id: 1 }] });

    await state().fetchMealPlanSuggestions(4);

    expect(mealPlanApi.getSuggestions).toHaveBeenCalledWith(4);
    expect(state().mealPlan).toMatchObject({ suggestions: [{ id: 1 }], loading: false });
  });

  it('explains that suggestions need a connection when offline', async () => {
    mealPlanApi.getSuggestions.mockRejectedValue(offline());

    await expect(state().fetchMealPlanSuggestions(4)).rejects.toThrow();
    expect(state().mealPlan.error).toMatch(/connection/i);
  });

  it('merges confirmed items and refreshed recipes into state', async () => {
    useStore.setState({ items: [], recipes: [{ id: 1, name: 'Chilli', plan_count: 0 }] });
    mealPlanApi.confirm.mockResolvedValue({
      itemsAdded: 1,
      items: [{ id: 5, name: 'Beans', recipe_id: 1 }],
      recipes: [{ id: 1, name: 'Chilli', plan_count: 1 }],
    });

    const result = await state().confirmMealPlan([1], []);

    expect(result.itemsAdded).toBe(1);
    expect(state().items).toHaveLength(1);
    expect(state().recipes[0].plan_count).toBe(1);
  });

  it('queues the confirmation when offline', async () => {
    mealPlanApi.confirm.mockRejectedValue(offline());

    const result = await state().confirmMealPlan([1, 2], [3], [7]);

    expect(result.queued).toBe(true);
    expect((await db.getSyncQueue())[0]).toMatchObject({
      action: 'mealplan.confirm',
      data: { recipeIds: [1, 2], excludedIngredientIds: [3], recurringItemIds: [7] },
    });
  });

  it('sends the picked recurring items with the confirmation', async () => {
    mealPlanApi.confirm.mockResolvedValue({ itemsAdded: 0, items: [], recipes: [] });

    await state().confirmMealPlan([1], [], [7, 8]);

    expect(mealPlanApi.confirm).toHaveBeenCalledWith([1], [], [7, 8], expect.any(String));
  });
});

describe('recurring items', () => {
  const milk = { id: 1, name: 'Milk', amount: null, category_id: 8 };

  it('fetches and caches recurring items, falling back to the cache offline', async () => {
    recurringApi.getAll.mockResolvedValue([milk]);
    await state().fetchRecurringItems();
    expect(state().recurringItems).toEqual([milk]);

    useStore.setState({ recurringItems: [] });
    recurringApi.getAll.mockRejectedValue(offline());
    await state().fetchRecurringItems();
    expect(state().recurringItems).toEqual([milk]);
  });

  it('creates, updates and deletes against the server', async () => {
    recurringApi.create.mockResolvedValue(milk);
    await state().createRecurringItem({ name: 'Milk', category_id: 8 });
    expect(state().recurringItems).toEqual([milk]);

    recurringApi.update.mockResolvedValue({ ...milk, amount: '2L' });
    await state().updateRecurringItem(1, { name: 'Milk', amount: '2L', category_id: 8 });
    expect(state().recurringItems[0].amount).toBe('2L');

    recurringApi.delete.mockResolvedValue(null);
    await state().deleteRecurringItem(1);
    expect(state().recurringItems).toEqual([]);
    expect(await db.getRecurringItems()).toEqual([]);
  });

  it('queues a recurring item created offline with a temp id', async () => {
    recurringApi.create.mockRejectedValue(offline());

    const created = await state().createRecurringItem({ name: 'Bread' });

    expect(created.id).toBeLessThan(0);
    expect(state().recurringItems[0].name).toBe('Bread');
    expect((await db.getSyncQueue())[0]).toMatchObject({
      action: 'recurring.create',
      data: { recurring: { name: 'Bread' } },
      tempId: created.id,
    });
  });

  it('surfaces a server rejection instead of queueing it', async () => {
    recurringApi.create.mockRejectedValue(new ApiError(409, '"Milk" is already a recurring item'));

    await expect(state().createRecurringItem({ name: 'milk' })).rejects.toThrow(/already/);
    expect(await db.getSyncQueue()).toHaveLength(0);
  });

  it('applies remote recurring changes', async () => {
    await state().handleRemoteChange({ type: 'recurring-created', data: milk });
    expect(state().recurringItems).toEqual([milk]);

    await state().handleRemoteChange({ type: 'recurring-updated', data: { ...milk, category_id: 3 } });
    expect(state().recurringItems[0].category_id).toBe(3);

    await state().handleRemoteChange({ type: 'recurring-deleted', data: { id: 1 } });
    expect(state().recurringItems).toEqual([]);
  });

  it('uncategorises recurring items when their category is deleted', async () => {
    useStore.setState({ categories: [{ id: 8, name: 'Dairy' }], recurringItems: [milk] });

    await state().handleRemoteChange({ type: 'category-deleted', data: { id: 8 } });

    expect(state().recurringItems[0].category_id).toBeNull();
  });
});

describe('categories', () => {
  it('creates, renames and deletes against the server', async () => {
    categoriesApi.create.mockResolvedValue({ id: 1, name: 'Dairy', sort_order: 1 });
    await state().createCategory('Dairy');
    expect(state().categories).toHaveLength(1);

    categoriesApi.update.mockResolvedValue({ id: 1, name: 'Milk & Cheese', sort_order: 1 });
    await state().updateCategory(1, 'Milk & Cheese');
    expect(state().categories[0].name).toBe('Milk & Cheese');

    categoriesApi.delete.mockResolvedValue(null);
    await state().deleteCategory(1);
    expect(state().categories).toHaveLength(0);
  });

  it('queues a category created offline with a temp id', async () => {
    categoriesApi.create.mockRejectedValue(offline());

    const category = await state().createCategory('Dairy');

    expect(category.id).toBeLessThan(0);
    expect((await db.getSyncQueue())[0]).toMatchObject({
      action: 'categories.create',
      tempId: category.id,
    });
  });
});

describe('remote change handling', () => {
  it('ignores the echo of a change this client made', async () => {
    const changeId = 'own-change';
    state().trackOwnChange(changeId);

    await state().handleRemoteChange({
      type: 'item-created',
      data: { id: 1, name: 'Milk' },
      changeId,
    });

    expect(state().items).toHaveLength(0);
  });

  it('applies a change made by another client', async () => {
    await state().handleRemoteChange({
      type: 'item-created',
      data: { id: 1, name: 'Milk' },
      changeId: 'someone-else',
    });

    expect(state().items).toHaveLength(1);
  });

  it('does not duplicate an item it already has', async () => {
    useStore.setState({ items: [{ id: 1, name: 'Milk' }] });

    await state().handleRemoteChange({ type: 'item-created', data: { id: 1, name: 'Milk' } });

    expect(state().items).toHaveLength(1);
  });

  it('prunes exactly the ids named in items-deleted-checked', async () => {
    useStore.setState({
      items: [{ id: 1 }, { id: 2 }, { id: 3 }],
    });

    await state().handleRemoteChange({
      type: 'items-deleted-checked',
      data: { ids: [1, 3], at: expect.any(Number) },
    });

    expect(state().items.map((i) => i.id)).toEqual([2]);
  });

  it('applies updates, deletions and reorders', async () => {
    useStore.setState({ items: [{ id: 1, name: 'Milk', checked: 0 }] });

    await state().handleRemoteChange({
      type: 'item-updated',
      data: { id: 1, name: 'Oat milk', checked: 0 },
    });
    expect(state().items[0].name).toBe('Oat milk');

    await state().handleRemoteChange({ type: 'item-deleted', data: { id: 1 } });
    expect(state().items).toHaveLength(0);
  });

  it('handles category and recipe events', async () => {
    await state().handleRemoteChange({
      type: 'category-created',
      data: { id: 1, name: 'Dairy', sort_order: 1 },
    });
    expect(state().categories).toHaveLength(1);

    await state().handleRemoteChange({ type: 'category-deleted', data: { id: 1 } });
    expect(state().categories).toHaveLength(0);

    await state().handleRemoteChange({ type: 'recipe-created', data: { id: 1, name: 'Pancakes' } });
    expect(state().recipes).toHaveLength(1);

    await state().handleRemoteChange({ type: 'recipe-deleted', data: { id: 1 } });
    expect(state().recipes).toHaveLength(0);

    await state().handleRemoteChange({ type: 'recipe-import-added', data: { id: 4, name: 'Laksa' } });
    await state().handleRemoteChange({ type: 'recipe-import-added', data: { id: 4, name: 'Laksa' } });
    expect(state().recipeImports).toEqual([{ id: 4, name: 'Laksa' }]);

    await state().handleRemoteChange({ type: 'recipe-import-removed', data: { id: 4 } });
    expect(state().recipeImports).toEqual([]);
  });

  it('warns about an unrecognized event type without throwing', async () => {
    const warn = vi.spyOn(console, 'warn');

    await expect(
      state().handleRemoteChange({ type: 'nonsense', data: {} })
    ).resolves.toBeUndefined();

    expect(warn).toHaveBeenCalled();
  });

  it('forgets a tracked changeId once the echo window elapses', async () => {
    vi.useFakeTimers();
    state().trackOwnChange('temporary');
    expect(state().ownChangeIds.has('temporary')).toBe(true);

    vi.advanceTimersByTime(30000);
    expect(state().ownChangeIds.has('temporary')).toBe(false);
    vi.useRealTimers();
  });
});

describe('theme', () => {
  beforeEach(() => {
    window.matchMedia = vi.fn().mockReturnValue({
      matches: false,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    });
  });

  it('persists the chosen theme and applies the dark class', () => {
    state().setTheme('dark');

    expect(localStorage.getItem('theme')).toBe('dark');
    expect(document.documentElement.classList.contains('dark')).toBe(true);
  });

  it('removes the dark class for the light theme', () => {
    state().setTheme('dark');
    state().setTheme('light');

    expect(document.documentElement.classList.contains('dark')).toBe(false);
  });

  it('resolves the system theme from the media query', () => {
    window.matchMedia = vi.fn().mockReturnValue({
      matches: true,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    });

    state().setTheme('system');

    expect(state().resolvedTheme).toBe('dark');
  });

  it('restores a saved theme and ignores a corrupt one', () => {
    localStorage.setItem('theme', 'dark');
    state().initTheme();
    expect(state().theme).toBe('dark');

    localStorage.setItem('theme', 'chartreuse');
    state().initTheme();
    expect(state().theme).toBe('dark'); // unchanged
  });
});

describe('offline support lifecycle', () => {
  it('tracks online/offline transitions', () => {
    const cleanup = state().initOfflineSupport();

    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    window.dispatchEvent(new Event('offline'));
    expect(state().isOnline).toBe(false);

    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(true);
    window.dispatchEvent(new Event('online'));
    expect(state().isOnline).toBe(true);

    cleanup();
  });

  it('stops listening after cleanup', () => {
    const cleanup = state().initOfflineSupport();
    cleanup();

    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    window.dispatchEvent(new Event('offline'));

    expect(state().isOnline).toBe(true); // listener removed
  });

  it('refetches everything after a successful flush', async () => {
    itemsApi.create.mockRejectedValue(offline());
    await state().createItem({ name: 'Milk' });

    itemsApi.create.mockResolvedValue({ id: 1, name: 'Milk' });
    itemsApi.getAll.mockResolvedValue([{ id: 1, name: 'Milk' }]);
    categoriesApi.getAll.mockResolvedValue([]);
    recipesApi.getAll.mockResolvedValue([]);
    recurringApi.getAll.mockResolvedValue([]);

    const cleanup = state().initOfflineSupport();
    window.dispatchEvent(new Event('online'));
    await vi.waitFor(() => expect(itemsApi.getAll).toHaveBeenCalled());

    expect(state().items[0].id).toBe(1); // temp id replaced by the real one
    expect(state().pendingSyncs).toBe(0);

    cleanup();
  });
});

describe('clearError', () => {
  it('resets the error state', () => {
    useStore.setState({ error: 'something went wrong' });
    state().clearError();
    expect(state().error).toBeNull();
  });
});

describe('shopping on a patchy connection', () => {
  /** A request that never answers, like one bar of signal. */
  const hang = () => new Promise(() => {});

  it('saves a change before sending it, so a killed app does not lose it', async () => {
    useStore.setState({ items: [{ id: 1, name: 'Milk', checked: 0 }] });
    itemsApi.toggleCheck.mockImplementation(hang);

    state().toggleItemCheck(1, true); // the app is killed while this is in the air
    await vi.waitFor(() => expect(itemsApi.toggleCheck).toHaveBeenCalled());

    const queue = await db.getSyncQueue();
    expect(queue).toHaveLength(1);
    expect(queue[0]).toMatchObject({
      action: 'items.toggleCheck',
      data: { id: 1, checked: true, at: expect.any(Number) },
      changeId: itemsApi.toggleCheck.mock.calls[0][2],
    });
  });

  it('takes the change off the queue once the server has it', async () => {
    useStore.setState({ items: [{ id: 1, name: 'Milk', checked: 0 }] });
    itemsApi.toggleCheck.mockResolvedValue({});

    await state().toggleItemCheck(1, true);

    expect(await db.getSyncQueue()).toHaveLength(0);
    expect(state().pendingSyncs).toBe(0);
  });

  it('keeps a later change behind earlier ones that are still waiting', async () => {
    // Offline: tick the milk. Back online: untick it before the queue is sent.
    useStore.setState({ items: [{ id: 1, name: 'Milk', checked: 0 }] });
    itemsApi.toggleCheck.mockRejectedValueOnce(offline());
    await state().toggleItemCheck(1, true);

    itemsApi.toggleCheck.mockResolvedValue({});
    await state().toggleItemCheck(1, false);

    // The untick did not overtake the tick: both wait, in order.
    expect(itemsApi.toggleCheck).toHaveBeenCalledTimes(1);
    const queue = await db.getSyncQueue();
    expect(queue.map((e) => e.data.checked)).toEqual([true, false]);
    expect(state().items[0].checked).toBe(0);
  });

  it('shows a new item straight away, before the server answers', async () => {
    itemsApi.create.mockImplementation(hang);

    state().createItem({ name: 'Bread' });
    await vi.waitFor(() => expect(state().items).toHaveLength(1));

    expect(state().items[0]).toMatchObject({ name: 'Bread', checked: 0 });
    expect(state().items[0].id).toBeLessThan(0);
  });

  it('swaps the placeholder for the saved item when the server answers', async () => {
    itemsApi.create.mockResolvedValue({ id: 8, name: 'Bread', checked: 0 });

    await state().createItem({ name: 'Bread' });

    expect(state().items.map((i) => i.id)).toEqual([8]);
    expect((await db.getItems()).map((i) => i.id)).toEqual([8]);
  });

  it('removes the placeholder if the server refuses the item', async () => {
    itemsApi.create.mockRejectedValue(new ApiError(400, 'Item name is required'));

    await expect(state().createItem({ name: ' ' })).rejects.toThrow();

    expect(state().items).toEqual([]);
    expect(await db.getItems()).toEqual([]);
  });

  it('queues a tick on an item whose add has not reached the server yet', async () => {
    itemsApi.create.mockRejectedValue(offline());
    const bread = await state().createItem({ name: 'Bread' });

    itemsApi.toggleCheck.mockResolvedValue({});
    await state().toggleItemCheck(bread.id, true);

    // Never sent with a placeholder id (the server would answer "not found").
    expect(itemsApi.toggleCheck).not.toHaveBeenCalled();
    expect((await db.getSyncQueue()).map((e) => e.action)).toEqual(['items.create', 'items.toggleCheck']);
  });

  it('sends the item as it was before an edit, for the server\'s merge', async () => {
    useStore.setState({ items: [{ id: 1, name: 'Milk', amount: '1', category_id: 8, checked: 0 }] });
    itemsApi.update.mockRejectedValue(offline());

    await state().updateItem(1, { name: 'Milk', amount: '2', category_id: 8 });

    const [entry] = await db.getSyncQueue();
    expect(entry.data.base).toEqual({ name: 'Milk', description: null, amount: '1', category_id: 8 });
    expect(itemsApi.update.mock.calls[0][3]).toEqual(entry.data.base);
  });

  it('shows the saved list at once while the server is slow', async () => {
    await db.saveItems([{ id: 1, name: 'Milk', checked: 0 }]);
    itemsApi.getAll.mockImplementation(hang);

    state().fetchItems();

    await vi.waitFor(() => expect(state().items).toHaveLength(1));
    expect(state().loading.items).toBe(false);
  });

  it('does not let a fetch wipe out changes still waiting to be sent', async () => {
    itemsApi.create.mockRejectedValue(offline());
    await state().createItem({ name: 'Bread' });

    // The signal half returns: the list loads, but the add has not gone yet.
    itemsApi.getAll.mockResolvedValue([{ id: 1, name: 'Milk', checked: 0 }]);
    await state().fetchItems();

    expect(state().items.map((i) => i.name)).toEqual(['Bread']);
    expect((await db.getItems()).map((i) => i.name)).toEqual(['Bread']);
  });

  it('ignores a fetch that started before a change made here', async () => {
    useStore.setState({ items: [{ id: 1, name: 'Milk', checked: 0 }] });
    let answer;
    itemsApi.getAll.mockImplementation(() => new Promise((r) => { answer = r; }));
    itemsApi.toggleCheck.mockResolvedValue({});

    const fetching = state().fetchItems();
    await vi.waitFor(() => expect(answer).toBeTypeOf('function'));
    await state().toggleItemCheck(1, true);
    answer([{ id: 1, name: 'Milk', checked: 0 }]); // the old copy arrives late
    await fetching;

    expect(state().items[0].checked).toBe(1);
  });

  it('tells you when a change made offline could not be saved', async () => {
    useStore.setState({ items: [{ id: 1, name: 'Milk', checked: 0 }] });
    itemsApi.delete.mockRejectedValueOnce(offline());
    await state().deleteItem(1);

    itemsApi.delete.mockRejectedValue(new ApiError(403, 'Not allowed'));
    for (const api of [itemsApi, categoriesApi, recipesApi, recurringApi]) api.getAll.mockResolvedValue([]);
    await state().resync();

    expect(state().error).toBe("A change you made offline couldn't be saved: Not allowed");
  });

  it('catches up with other phones after sending what was queued', async () => {
    itemsApi.toggleCheck.mockRejectedValueOnce(offline());
    useStore.setState({ items: [{ id: 1, name: 'Milk', checked: 0 }] });
    await state().toggleItemCheck(1, true);

    itemsApi.toggleCheck.mockResolvedValue({});
    itemsApi.getAll.mockResolvedValue([
      { id: 1, name: 'Milk', checked: 1 },
      { id: 2, name: 'Eggs', checked: 0 }, // added on the other phone meanwhile
    ]);
    categoriesApi.getAll.mockResolvedValue([]);
    recipesApi.getAll.mockResolvedValue([]);
    recurringApi.getAll.mockResolvedValue([]);

    await state().resync();

    expect(state().items.map((i) => i.name).sort()).toEqual(['Eggs', 'Milk']);
    expect(await db.getSyncQueue()).toHaveLength(0);
  });

  it('adds an item it hears an update for but never heard created', async () => {
    await state().handleRemoteChange({ type: 'item-updated', data: { id: 5, name: 'Eggs', checked: 1 } });
    expect(state().items.map((i) => i.id)).toEqual([5]);
  });

  it('keeps unsaved items when another phone reorders the list', async () => {
    useStore.setState({ items: [{ id: -5, name: 'Bread', checked: 0 }] });
    await state().handleRemoteChange({
      type: 'items-reordered',
      data: [{ id: 1, name: 'Milk', checked: 0, position_in_list: 1 }],
    });
    expect(state().items.map((i) => i.name).sort()).toEqual(['Bread', 'Milk']);
  });

  it('points items at a new aisle\'s real id once it is saved', async () => {
    categoriesApi.create.mockRejectedValue(offline());
    const aisle = await state().createCategory('Snacks');
    itemsApi.create.mockRejectedValue(offline());
    await state().createItem({ name: 'Crisps', category_id: aisle.id });

    categoriesApi.create.mockResolvedValue({ id: 30, name: 'Snacks', sort_order: 11 });
    itemsApi.create.mockResolvedValue({ id: 31, name: 'Crisps', category_id: 30, checked: 0 });
    for (const api of [itemsApi, categoriesApi, recipesApi, recurringApi]) api.getAll.mockImplementation(hang);

    state().resync();
    await vi.waitFor(async () => expect(await db.getSyncQueue()).toHaveLength(0));

    expect(itemsApi.create).toHaveBeenLastCalledWith({ name: 'Crisps', category_id: 30 }, expect.any(String));
    expect(state().categories.find((c) => c.name === 'Snacks').id).toBe(30);
    expect(state().items).toEqual([expect.objectContaining({ id: 31, category_id: 30 })]);
  });
});

describe('sync status for the list header', () => {
  it('marks changes as stuck when a send fails, and clears that once they go', async () => {
    useStore.setState({ items: [{ id: 1, name: 'Milk', checked: 0 }] });
    itemsApi.toggleCheck.mockRejectedValueOnce(offline());
    await state().toggleItemCheck(1, true);
    expect(state().syncBlocked).toBe(true);

    itemsApi.toggleCheck.mockResolvedValue({});
    for (const api of [itemsApi, categoriesApi, recipesApi, recurringApi]) api.getAll.mockResolvedValue([]);
    await state().resync();

    expect(state().syncBlocked).toBe(false);
    expect(state().pendingSyncs).toBe(0);
  });

  it('shows Syncing while catching up, for at least a moment', async () => {
    for (const api of [itemsApi, categoriesApi, recipesApi, recurringApi]) api.getAll.mockResolvedValue([]);
    const catchingUp = state().resync();
    expect(state().syncing).toBe(true);

    await catchingUp;
    expect(state().syncing).toBe(true); // still up, so it does not flicker

    await vi.waitFor(() => expect(state().syncing).toBe(false), { timeout: 2000 });
  });

  it('gives the next try a chance when the phone comes back online', () => {
    const cleanup = state().initOfflineSupport();
    useStore.setState({ syncBlocked: true });

    window.dispatchEvent(new Event('online'));

    expect(state().syncBlocked).toBe(false);
    cleanup();
  });
});
