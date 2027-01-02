import express from 'express';
import { getDatabase } from '../db/database.js';
import { seedCategories } from '../db/seed.js';

const router = express.Router();

/**
 * POST /api/__e2e__/reset
 * Wipe every table and re-seed the default categories, so each end-to-end
 * test starts from the same empty list. Only mounted when E2E_RESET=true.
 */
router.post('/reset', (req, res) => {
  const db = getDatabase();
  db.transaction(() => {
    for (const table of [
      'recipe_plan_history',
      'recipe_ingredients',
      'items',
      'recipes',
      'recurring_items',
      'item_category_mappings',
      'categories',
      'processed_changes',
      'recipe_imports',
      'tick_log',
    ]) {
      db.prepare(`DELETE FROM ${table}`).run();
    }
    db.prepare('DELETE FROM sqlite_sequence').run();
  })();
  seedCategories();
  res.json({ ok: true });
});

export default router;
