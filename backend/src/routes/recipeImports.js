import express from 'express';
import { getDatabase } from '../db/database.js';
import eventEmitter from '../services/events.js';
import { recipesFromJsonLd } from '../services/recipeImport/extractRecipe.js';
import {
  ImportError, draftFromPage, previewFromText, previewFromUrl,
} from '../services/recipeImport/index.js';
import { badRequest, handler, notFound } from '../utils/http.js';

/**
 * Recipes waiting to be reviewed: sent from the iPhone share sheet by a
 * Shortcut, which reads the recipe data off the page open in Safari (so it
 * works for sites that refuse the server, and pages behind your own login).
 * The app shows them on the Recipes tab; nothing becomes a recipe until it
 * is saved there.
 */
const router = express.Router();

// A Shortcut's "File" body may arrive as text or octet-stream rather than JSON.
router.use(express.text({ type: ['text/*', 'application/octet-stream'], limit: '3mb' }));
router.use((req, res, next) => {
  if (typeof req.body === 'string') {
    try {
      req.body = JSON.parse(req.body);
    } catch {
      return res.status(400).json({ error: 'Send JSON', message: 'The Shortcut sent something the server could not read.' });
    }
  }
  return next();
});

/** Most JSON-LD text a Shortcut may send. */
const MAX_LD_CHARS = 2_000_000;

const toEntry = (row) => ({
  id: row.id,
  url: row.url,
  name: row.name,
  created_at: row.created_at,
  ...JSON.parse(row.payload),
});

/**
 * GET /api/recipe-imports
 * Waiting imports, oldest first.
 */
router.get('/', handler('listing recipe imports', (req, res) => {
  const rows = getDatabase().prepare('SELECT * FROM recipe_imports ORDER BY id ASC').all();
  res.json(rows.map(toEntry));
}));

/**
 * Read the recipe a Shortcut sent. `ld_json` is the page's JSON-LD script
 * blocks (a string or a list of strings); without it the server fetches
 * `url` itself; `text` is copied ingredient text.
 */
async function draftFor(db, { url, title, ld_json: ldJson, text }) {
  if (typeof text === 'string' && text.trim()) {
    return previewFromText(db, text.slice(0, 50000), { name: title ?? '', url: url ?? '' });
  }
  const blocks = (Array.isArray(ldJson) ? ldJson : [ldJson]).filter((b) => typeof b === 'string');
  const joined = blocks.join('').length;
  if (joined > MAX_LD_CHARS) throw badRequest('That page sent too much data');
  if (blocks.length > 0) {
    const html = blocks.map((b) => `<script type="application/ld+json">${b}</script>`).join('\n');
    const recipes = recipesFromJsonLd(html);
    if (recipes.some((r) => r.ingredients.length > 0)) {
      return draftFromPage(db, { url: url ?? '', recipes, title: title ?? '' });
    }
  }
  if (typeof url !== 'string' || !url.trim()) throw badRequest('Send a url');
  return previewFromUrl(db, url.trim());
}

/**
 * POST /api/recipe-imports
 * Body: { url, title?, ld_json?, text? } from the Shortcut.
 */
router.post('/', async (req, res, next) => {
  const db = getDatabase();
  try {
    const preview = await draftFor(db, req.body ?? {});
    const url = typeof req.body?.url === 'string' ? req.body.url.trim().slice(0, 2000) : null;
    const name = preview.draft.name || req.body?.title || 'Untitled recipe';
    const { lastInsertRowid } = db
      .prepare('INSERT INTO recipe_imports (url, name, payload) VALUES (?, ?, ?)')
      .run(url, name, JSON.stringify(preview));
    const entry = toEntry(db.prepare('SELECT * FROM recipe_imports WHERE id = ?').get(lastInsertRowid));
    eventEmitter.emitChange('recipe-import-added', entry);
    // The Shortcut shows `message` to the person who shared the page.
    res.status(201).json({ ...entry, message: `${name} is waiting on the Recipes tab.` });
  } catch (error) {
    if (error instanceof ImportError) {
      return res.status(422).json({ error: error.message, code: error.code, message: error.message });
    }
    if (error?.status && error.status < 500) {
      return res.status(error.status).json({ error: error.message, message: error.message });
    }
    console.error('Error saving recipe import:', error);
    return next(error);
  }
});

/**
 * DELETE /api/recipe-imports/:id
 * Once a waiting import is saved as a recipe or discarded.
 */
router.delete('/:id', handler('removing recipe import', (req, res) => {
  const { id } = req.params;
  const { changeId } = req.body ?? {};
  const result = getDatabase().prepare('DELETE FROM recipe_imports WHERE id = ?').run(id);
  if (result.changes === 0) throw notFound('Import not found');
  eventEmitter.emitChange('recipe-import-removed', { id: Number(id) }, changeId);
  res.status(204).send();
}));

export default router;
