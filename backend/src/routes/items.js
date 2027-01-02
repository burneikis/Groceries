import express from 'express';
import { getDatabase } from '../db/database.js';
import { SELECT_ALL_ITEMS, SELECT_ITEM_BY_ID, SELECT_RECIPE_INGREDIENTS } from '../db/queries.js';
import { getSuggestedCategory, learnCategoryMapping } from '../services/categorization.js';
import eventEmitter from '../services/events.js';
import { propagateCategory } from '../services/categorySync.js';
import { placeItem } from '../services/itemPlacement.js';
import { loadItems } from '../services/mealplan.js';
import { emitRecurringUpdates } from '../services/recurring.js';
import { logClear, logTick } from '../services/shopOrder.js';
import { badRequest, handler, notFound } from '../utils/http.js';

const router = express.Router();

/**
 * Keep a recipe's ingredient in sync when its list item is edited.
 * Items added from a recipe carry `recipe_id`; the ingredient is matched by
 * its (case-insensitive) name as it was before the edit.
 * @param {import('better-sqlite3').Database} db
 * @param {object} previousItem - the item row before the update
 * @param {object} update - { name, description, amount, category_id }
 * @returns {number|null} the recipe id whose ingredients changed, if any
 */
function syncRecipeIngredient(db, previousItem, update) {
  if (!previousItem?.recipe_id) return null;

  const result = db.prepare(`
    UPDATE recipe_ingredients
    SET name = ?, description = ?, amount = ?, category_id = ?
    WHERE recipe_id = ? AND LOWER(name) = LOWER(?)
  `).run(
    update.name,
    update.description,
    update.amount,
    update.category_id,
    previousItem.recipe_id,
    previousItem.name
  );

  return result.changes > 0 ? previousItem.recipe_id : null;
}

/**
 * @returns {object|null} a recipe with its ingredients, for change events
 */
function recipeWithIngredients(db, recipeId) {
  const recipe = db.prepare('SELECT * FROM recipes WHERE id = ?').get(recipeId);
  if (!recipe) return null;
  return { ...recipe, ingredients: db.prepare(SELECT_RECIPE_INGREDIENTS).all(recipeId) };
}

const EDITABLE_FIELDS = ['name', 'description', 'amount', 'category_id'];

/** Compare field values the way they are stored: trimmed, blank as null. */
const normalizeField = (field, value) => {
  if (value === undefined || value === null || value === '') return null;
  if (field === 'category_id') return Number(value) || null;
  return String(value).trim() || null;
};

/**
 * Three-way merge for an edit made from an older copy of an item.
 *
 * A phone that edited an item offline sends `base`: the item as it looked
 * when the edit was made. Any field the phone did not change (submitted
 * equals base) keeps the server's current value, so replaying an old edit
 * of the amount does not undo another phone's newer change of the aisle.
 * Without `base` the submitted fields win, as before.
 *
 * @param {object} current - the item as stored now
 * @param {object} submitted - the request body
 * @param {object} [base] - the item as the phone saw it before editing
 */
export function mergeEdit(current, submitted, base) {
  const merged = {};
  for (const field of EDITABLE_FIELDS) {
    const unchangedByPhone = base && typeof base === 'object'
      && normalizeField(field, submitted[field]) === normalizeField(field, base[field]);
    merged[field] = unchangedByPhone ? (current[field] ?? null) : submitted[field];
  }
  return merged;
}

/** @returns {object[]} every item in canonical list order */
const allItems = (db) => db.prepare(SELECT_ALL_ITEMS).all();

/** @returns {object|undefined} a single item with its category info */
const itemById = (db, id) => db.prepare(SELECT_ITEM_BY_ID).get(id);

/**
 * GET /api/items
 * Get all items with category information
 */
router.get('/', handler('fetching items', (req, res) => {
  res.json(allItems(getDatabase()));
}));

/**
 * GET /api/items/suggest-category?name=...
 * Return a suggested category_id for the given item name based on learned mappings
 */
router.get('/suggest-category', handler('suggesting category', (req, res) => {
  const { name } = req.query;
  if (!name || name.trim().length === 0) {
    throw badRequest('name query param is required');
  }
  res.json({ category_id: getSuggestedCategory(name.trim()) });
}));

/**
 * POST /api/items
 * Create a new item, auto-categorizing it when no category is supplied
 */
router.post('/', handler('creating item', (req, res) => {
  const { name, description, amount, category_id, changeId } = req.body;

  if (!name || name.trim().length === 0) {
    throw badRequest('Item name is required');
  }

  const db = getDatabase();
  const suggestedCategoryId = category_id || getSuggestedCategory(name) || null;

  const { position, categoryId } = placeItem(db, name, suggestedCategoryId, {
    preferGivenCategory: Boolean(category_id)
  });

  const result = db.prepare(`
    INSERT INTO items (name, description, amount, category_id, position_in_list, checked)
    VALUES (?, ?, ?, ?, ?, 0)
  `).run(
    name.trim(),
    description?.trim() || null,
    amount?.trim() || null,
    categoryId,
    position
  );

  if (categoryId) {
    learnCategoryMapping(name, categoryId);
  }

  const newItem = itemById(db, result.lastInsertRowid);
  eventEmitter.emitChange('item-created', newItem, changeId);
  res.status(201).json(newItem);
}));

/**
 * PUT /api/items/reorder
 * Reorder items by updating their position_in_list
 * Note: must come before /:id so "reorder" is not matched as an id
 */
router.put('/reorder', handler('reordering items', (req, res) => {
  const { items, changeId } = req.body;
  if (!Array.isArray(items)) {
    throw badRequest('items must be an array');
  }

  const db = getDatabase();
  const update = db.prepare('UPDATE items SET position_in_list = ? WHERE id = ?');
  db.transaction(() => {
    for (const { id, position_in_list } of items) {
      if (id == null || position_in_list == null) {
        throw badRequest('Each item must have id and position_in_list');
      }
      update.run(position_in_list, id);
    }
  })();

  const updatedItems = allItems(db);
  eventEmitter.emitChange('items-reordered', updatedItems, changeId);
  res.json(updatedItems);
}));

/**
 * DELETE /api/items/checked
 * Delete checked items. When `ids` is supplied only those items are removed,
 * which keeps an offline client's replayed request from deleting items that
 * somebody else checked in the meantime.
 * Note: must come before /:id so "checked" is not matched as an id
 */
router.delete('/checked', handler('deleting checked items', (req, res) => {
  const { ids, changeId, at } = req.body ?? {};
  const db = getDatabase();

  let deletedIds;
  if (Array.isArray(ids)) {
    const placeholders = Array(ids.length).fill('?').join(',');
    deletedIds = ids.length === 0
      ? []
      : db.prepare(`SELECT id FROM items WHERE checked = 1 AND id IN (${placeholders})`)
          .all(...ids)
          .map((row) => row.id);
  } else {
    deletedIds = db.prepare('SELECT id FROM items WHERE checked = 1').all().map((row) => row.id);
  }

  if (deletedIds.length > 0) {
    const placeholders = Array(deletedIds.length).fill('?').join(',');
    db.transaction(() => {
      db.prepare(`DELETE FROM items WHERE id IN (${placeholders})`).run(...deletedIds);
      logClear(db, at);
    })();
  }

  eventEmitter.emitChange('items-deleted-checked', { ids: deletedIds }, changeId);
  res.json({ message: 'Checked items deleted', deletedCount: deletedIds.length });
}));

/**
 * PUT /api/items/:id
 * Update an item
 */
router.put('/:id', handler('updating item', (req, res) => {
  const { id } = req.params;
  const { changeId, base } = req.body;

  if (!req.body.name || req.body.name.trim().length === 0) {
    throw badRequest('Item name is required');
  }

  const db = getDatabase();
  const previousItem = itemById(db, id);
  if (!previousItem) {
    throw notFound('Item not found');
  }

  const { name, description, amount, category_id } = mergeEdit(previousItem, req.body, base);
  const update = {
    name: name.trim(),
    description: description?.trim() || null,
    amount: amount?.trim() || null,
    category_id: category_id || null,
  };

  const synced = db.transaction(() => {
    db.prepare(`
      UPDATE items
      SET name = ?, description = ?, amount = ?, category_id = ?, updated_at = CURRENT_TIMESTAMP
      WHERE id = ?
    `).run(update.name, update.description, update.amount, update.category_id, id);

    // The item's own recipe mirrors the whole edit (it can follow a rename);
    // everywhere else only the category is shared.
    const ownRecipeId = syncRecipeIngredient(db, previousItem, update);
    const fanOut = propagateCategory(db, {
      name: update.name,
      categoryId: update.category_id,
      excludeItemId: id,
      excludeRecipeId: ownRecipeId,
    });

    return {
      itemIds: fanOut.itemIds,
      recipeIds: ownRecipeId ? [ownRecipeId, ...fanOut.recipeIds] : fanOut.recipeIds,
      recurringIds: fanOut.recurringIds,
    };
  })();

  if (category_id) {
    learnCategoryMapping(name, category_id);
  }

  const updatedItem = itemById(db, id);
  eventEmitter.emitChange('item-updated', updatedItem, changeId);

  loadItems(db, synced.itemIds)
    .forEach((item) => eventEmitter.emitChange('item-updated', item, changeId));
  synced.recipeIds
    .map((recipeId) => recipeWithIngredients(db, recipeId))
    .filter(Boolean)
    .forEach((recipe) => eventEmitter.emitChange('recipe-updated', recipe, changeId));
  emitRecurringUpdates(db, synced.recurringIds, changeId);

  res.json(updatedItem);
}));

/**
 * PATCH /api/items/:id/check
 * Toggle the checked status of an item, repositioning it within its category:
 * newly checked items go to the top of the checked group, unchecked items to
 * the bottom of the unchecked group. `at` is when it was ticked (ms), which
 * can be well before now if the phone was offline.
 */
router.patch('/:id/check', handler('toggling item check', (req, res) => {
  const { id } = req.params;
  const { checked, changeId, at } = req.body;

  if (typeof checked !== 'boolean') {
    throw badRequest('checked must be a boolean');
  }

  const db = getDatabase();
  const item = db.prepare('SELECT id, name, category_id, checked FROM items WHERE id = ?').get(id);
  if (!item) {
    throw notFound('Item not found');
  }

  const boundary = db.prepare(`
    SELECT COALESCE(MAX(position_in_list), 0) as max_pos,
           COALESCE(MIN(position_in_list), 0) as min_pos
    FROM items
    WHERE checked = ? AND category_id IS ?
  `).get(checked ? 1 : 0, item.category_id);

  const position = checked ? boundary.min_pos - 1 : boundary.max_pos + 1;

  db.transaction(() => {
    db.prepare(`
      UPDATE items
      SET checked = ?, position_in_list = ?, updated_at = CURRENT_TIMESTAMP
      WHERE id = ?
    `).run(checked ? 1 : 0, position, id);
    if (Boolean(item.checked) !== checked) logTick(db, item, checked, at);
  })();

  const updatedItem = itemById(db, id);
  eventEmitter.emitChange('item-updated', updatedItem, changeId);
  res.json(updatedItem);
}));

/**
 * DELETE /api/items/:id
 * Delete a single item
 */
router.delete('/:id', handler('deleting item', (req, res) => {
  const { id } = req.params;
  const { changeId } = req.body ?? {};

  const result = getDatabase().prepare('DELETE FROM items WHERE id = ?').run(id);
  if (result.changes === 0) {
    throw notFound('Item not found');
  }

  eventEmitter.emitChange('item-deleted', { id: parseInt(id, 10) }, changeId);
  res.status(204).send();
}));

export default router;
