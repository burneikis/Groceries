import express from 'express';
import { getDatabase } from '../db/database.js';
import { SELECT_RECIPE_INGREDIENTS } from '../db/queries.js';
import { getSuggestedCategory, learnCategoryMapping } from '../services/categorization.js';
import { propagateCategory } from '../services/categorySync.js';
import { insertRecipeItems, loadItems, stampPlanned } from '../services/mealplan.js';
import eventEmitter from '../services/events.js';
import { emitRecurringUpdates } from '../services/recurring.js';
import { ImportError, previewFromText, previewFromUrl } from '../services/recipeImport/index.js';
import { ApiError, badRequest, handler, notFound } from '../utils/http.js';

const router = express.Router();

/**
 * Load a recipe together with its ingredients.
 * @param {import('better-sqlite3').Database} db
 * @param {number|string} id
 * @returns {object|null}
 */
function getRecipeWithIngredients(db, id) {
  const recipe = db.prepare('SELECT * FROM recipes WHERE id = ?').get(id);
  if (!recipe) return null;

  return {
    ...recipe,
    ingredients: db.prepare(SELECT_RECIPE_INGREDIENTS).all(id),
  };
}

/**
 * Replace the ingredient rows of a recipe. Assumes an open transaction.
 * @param {import('better-sqlite3').Database} db
 * @param {number|string} recipeId
 * @param {object[]} ingredients
 */
function replaceIngredients(db, recipeId, ingredients) {
  db.prepare('DELETE FROM recipe_ingredients WHERE recipe_id = ?').run(recipeId);
  if (ingredients.length === 0) return;

  const insert = db.prepare(`
    INSERT INTO recipe_ingredients (recipe_id, name, description, amount, category_id, position)
    VALUES (?, ?, ?, ?, ?, ?)
  `);

  ingredients.forEach((ing, index) => {
    if (!ing.name || ing.name.trim().length === 0) {
      throw badRequest('Each ingredient must have a name');
    }
    const name = ing.name.trim();
    const suggested = getSuggestedCategory(name);
    const categoryId = Number(ing.category_id) || null;
    insert.run(
      recipeId,
      name,
      textOrNull(ing.description),
      textOrNull(ing.amount),
      categoryId || suggested || null,
      ing.position ?? index
    );
    // An aisle picked in the recipe editor teaches the add bar and later
    // imports, as one picked on the list does.
    if (categoryId && categoryId !== suggested) learnCategoryMapping(name, categoryId);
  });
}

/** Trimmed text, or null when empty or not text. */
const textOrNull = (value) => (typeof value === 'string' && value.trim() ? value.trim() : null);

/**
 * The link and serving count a recipe may carry (both optional).
 * @param {object} body
 * @returns {{source_url: string|null, servings: number|null}}
 */
function recipeExtras(body) {
  const url = textOrNull(body.source_url);
  if (url && !/^https?:\/\//i.test(url)) throw badRequest('source_url must be a web link');
  const servings = body.servings == null || body.servings === '' ? null : Number(body.servings);
  if (servings !== null && (!Number.isInteger(servings) || servings < 1 || servings > 200)) {
    throw badRequest('servings must be a whole number from 1 to 200');
  }
  return { source_url: url ? url.slice(0, 2000) : null, servings };
}

/**
 * Push ingredient edits onto the grocery-list items that came from this recipe.
 * Items are matched by name (case-insensitive), so a renamed ingredient leaves
 * its list item untouched rather than guessing at the pairing.
 * Assumes an open transaction.
 * @param {import('better-sqlite3').Database} db
 * @param {number|string} recipeId
 * @param {object[]} ingredients - the ingredients as just stored
 * @returns {number[]} ids of the items that changed
 */
function syncRecipeItems(db, recipeId, ingredients) {
  const items = db.prepare('SELECT id, name FROM items WHERE recipe_id = ?').all(recipeId);
  if (items.length === 0) return [];

  const byName = new Map(ingredients.map((ing) => [ing.name.toLowerCase(), ing]));
  const update = db.prepare(`
    UPDATE items
    SET description = ?, amount = ?, category_id = ?, updated_at = CURRENT_TIMESTAMP
    WHERE id = ?
  `);

  const changedIds = [];
  for (const item of items) {
    const ing = byName.get(item.name.toLowerCase());
    if (!ing) continue;
    update.run(ing.description, ing.amount, ing.category_id, item.id);
    changedIds.push(item.id);
  }
  return changedIds;
}

/**
 * GET /api/recipes
 * Get all recipes (without ingredients)
 */
router.get('/', handler('fetching recipes', (req, res) => {
  res.json(getDatabase().prepare('SELECT * FROM recipes ORDER BY name ASC').all());
}));

/**
 * Turn an import failure into a 422 the app can word from its code.
 * @param {unknown} error
 */
function importFailure(error) {
  if (error instanceof ImportError) {
    const failure = new ApiError(422, error.message);
    failure.body = { error: error.message, code: error.code, title: error.title ?? null };
    return failure;
  }
  return error;
}

/**
 * POST /api/recipes/import/preview
 * Body: { url } or { text, name?, url? }, optionally { choice } for a page
 * with several recipes. Reads the recipe and returns a draft for review;
 * writes nothing.
 */
router.post('/import/preview', async (req, res, next) => {
  const { url, text, name, choice } = req.body ?? {};
  const db = getDatabase();
  try {
    if (typeof text === 'string' && text.trim()) {
      return res.json(previewFromText(db, text.slice(0, 50000), { name, url }));
    }
    if (typeof url !== 'string' || !url.trim()) throw badRequest('Send a url or some text');
    return res.json(await previewFromUrl(db, url.trim(), { choice }));
  } catch (error) {
    const failure = importFailure(error);
    if (failure.body) return res.status(422).json(failure.body);
    if (failure instanceof ApiError) return res.status(failure.status).json({ error: failure.message });
    console.error('Error previewing recipe import:', failure);
    return next(failure);
  }
});

/**
 * GET /api/recipes/:id
 * Get a recipe with all its ingredients
 */
router.get('/:id', handler('fetching recipe', (req, res) => {
  const recipe = getRecipeWithIngredients(getDatabase(), req.params.id);
  if (!recipe) throw notFound('Recipe not found');
  res.json(recipe);
}));

/**
 * POST /api/recipes
 * Body: { name, ingredients: [{ name, description, amount, category_id, position }] }
 */
router.post('/', handler('creating recipe', (req, res) => {
  const { name, ingredients = [], is_regular = false, changeId } = req.body;

  if (!name || name.trim().length === 0) {
    throw badRequest('Recipe name is required');
  }

  const extras = recipeExtras(req.body);
  const db = getDatabase();
  const recipeId = db.transaction(() => {
    const { lastInsertRowid } = db
      .prepare('INSERT INTO recipes (name, is_regular, source_url, servings) VALUES (?, ?, ?, ?)')
      .run(name.trim(), is_regular ? 1 : 0, extras.source_url, extras.servings);
    replaceIngredients(db, lastInsertRowid, ingredients);
    return lastInsertRowid;
  })();

  const newRecipe = getRecipeWithIngredients(db, recipeId);
  eventEmitter.emitChange('recipe-created', newRecipe, changeId);
  res.status(201).json(newRecipe);
}));

/**
 * PUT /api/recipes/:id
 * Body: { name, ingredients: [...] } - ingredients are replaced wholesale
 */
router.put('/:id', handler('updating recipe', (req, res) => {
  const { id } = req.params;
  const { name, ingredients = [], is_regular, changeId } = req.body;

  if (!name || name.trim().length === 0) {
    throw badRequest('Recipe name is required');
  }

  const db = getDatabase();
  const synced = db.transaction(() => {
    // `is_regular` is optional: only overwrite it when the client sent it.
    const result = is_regular === undefined
      ? db.prepare('UPDATE recipes SET name = ? WHERE id = ?').run(name.trim(), id)
      : db
        .prepare('UPDATE recipes SET name = ?, is_regular = ? WHERE id = ?')
        .run(name.trim(), is_regular ? 1 : 0, id);
    if (result.changes === 0) {
      throw notFound('Recipe not found');
    }
    // Link and servings are optional too: only written when sent.
    if ('source_url' in req.body || 'servings' in req.body) {
      const extras = recipeExtras(req.body);
      if ('source_url' in req.body) db.prepare('UPDATE recipes SET source_url = ? WHERE id = ?').run(extras.source_url, id);
      if ('servings' in req.body) db.prepare('UPDATE recipes SET servings = ? WHERE id = ?').run(extras.servings, id);
    }
    replaceIngredients(db, id, ingredients);

    const stored = db.prepare('SELECT * FROM recipe_ingredients WHERE recipe_id = ?').all(id);
    const itemIds = new Set(syncRecipeItems(db, id, stored));
    const recipeIds = new Set();
    const recurringIds = new Set();

    // A category is a property of the name, so share it with duplicate list
    // items and any other recipe using the same ingredient.
    for (const ing of stored) {
      const fanOut = propagateCategory(db, {
        name: ing.name,
        categoryId: ing.category_id,
        excludeRecipeId: id,
      });
      fanOut.itemIds.forEach((itemId) => itemIds.add(itemId));
      fanOut.recipeIds.forEach((recipeId) => recipeIds.add(recipeId));
      fanOut.recurringIds.forEach((recurringId) => recurringIds.add(recurringId));
    }

    return { itemIds: [...itemIds], recipeIds: [...recipeIds], recurringIds: [...recurringIds] };
  })();

  const updatedRecipe = getRecipeWithIngredients(db, id);
  eventEmitter.emitChange('recipe-updated', updatedRecipe, changeId);
  synced.recipeIds
    .map((recipeId) => getRecipeWithIngredients(db, recipeId))
    .filter(Boolean)
    .forEach((recipe) => eventEmitter.emitChange('recipe-updated', recipe, changeId));
  loadItems(db, synced.itemIds).forEach((item) => eventEmitter.emitChange('item-updated', item, changeId));
  emitRecurringUpdates(db, synced.recurringIds, changeId);
  res.json(updatedRecipe);
}));

/**
 * PATCH /api/recipes/:id/regular
 * Body: { is_regular } - lightweight toggle for the dinner wizard pool
 */
router.patch('/:id/regular', handler('updating recipe', (req, res) => {
  const { id } = req.params;
  const { is_regular, changeId } = req.body ?? {};

  if (typeof is_regular !== 'boolean' && is_regular !== 0 && is_regular !== 1) {
    throw badRequest('is_regular must be a boolean');
  }

  const db = getDatabase();
  const result = db
    .prepare('UPDATE recipes SET is_regular = ? WHERE id = ?')
    .run(is_regular ? 1 : 0, id);
  if (result.changes === 0) {
    throw notFound('Recipe not found');
  }

  const updated = getRecipeWithIngredients(db, id);
  eventEmitter.emitChange('recipe-updated', updated, changeId);
  res.json(updated);
}));

/**
 * DELETE /api/recipes/:id
 * Delete a recipe (cascade deletes ingredients)
 */
router.delete('/:id', handler('deleting recipe', (req, res) => {
  const { id } = req.params;
  const { changeId } = req.body ?? {};

  const result = getDatabase().prepare('DELETE FROM recipes WHERE id = ?').run(id);
  if (result.changes === 0) {
    throw notFound('Recipe not found');
  }

  eventEmitter.emitChange('recipe-deleted', { id: parseInt(id, 10) }, changeId);
  res.status(204).send();
}));

/**
 * POST /api/recipes/:id/add-to-list
 * Add all recipe ingredients to the grocery list.
 * Counts as cooking the recipe, same as a wizard confirm.
 */
router.post('/:id/add-to-list', handler('adding recipe to list', (req, res) => {
  const { id } = req.params;
  const { changeId } = req.body ?? {};
  const db = getDatabase();

  const ingredients = db.prepare('SELECT * FROM recipe_ingredients WHERE recipe_id = ?').all(id);
  if (ingredients.length === 0) {
    throw notFound('Recipe not found or has no ingredients');
  }

  const recipeId = parseInt(id, 10);
  const addedItemIds = db.transaction(() => {
    const itemIds = insertRecipeItems(db, id, { ingredients });
    stampPlanned(db, [recipeId]);
    return itemIds;
  })();

  const addedItems = loadItems(db, addedItemIds);
  addedItems.forEach((item) => eventEmitter.emitChange('item-created', item, changeId));

  const recipe = db.prepare('SELECT * FROM recipes WHERE id = ?').get(recipeId);
  eventEmitter.emitChange('recipe-updated', recipe, changeId);

  res.status(201).json({
    message: 'Recipe ingredients added to list',
    itemsAdded: addedItems.length,
    items: addedItems,
    recipe,
  });
}));

/**
 * DELETE /api/recipes/:id/remove-from-list
 * Remove all grocery list items that came from this recipe
 */
router.delete('/:id/remove-from-list', handler('removing recipe from list', (req, res) => {
  const { id } = req.params;
  const { changeId } = req.body ?? {};
  const db = getDatabase();

  const itemsToRemove = db.prepare('SELECT id FROM items WHERE recipe_id = ?').all(id);
  if (itemsToRemove.length === 0) {
    return res.json({ message: 'No items to remove', itemsRemoved: 0 });
  }

  db.prepare('DELETE FROM items WHERE recipe_id = ?').run(id);
  itemsToRemove.forEach((item) => eventEmitter.emitChange('item-deleted', { id: item.id }, changeId));

  res.json({ message: 'Recipe ingredients removed from list', itemsRemoved: itemsToRemove.length });
}));

export default router;
