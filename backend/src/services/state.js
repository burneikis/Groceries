import { SELECT_ALL_ITEMS, SELECT_ALL_RECURRING, SELECT_RECIPE_INGREDIENTS } from '../db/queries.js';
import { badRequest } from '../utils/http.js';
import eventEmitter from './events.js';

/** Marks a backup file, so importing something else fails early. */
export const BACKUP_FORMAT = 'groceries-backup';
export const BACKUP_VERSION = 1;

/**
 * Every table, in the order rows must be inserted so foreign keys resolve.
 * Deletion runs in reverse.
 */
export const TABLES = [
  'categories',
  'recipes',
  'recipe_ingredients',
  'recipe_plan_history',
  'recurring_items',
  'items',
  'item_category_mappings',
  'tick_log',
];

/**
 * Tables added after backups already existed. A backup without one is still
 * valid, and restoring it leaves that table as it is.
 */
export const OPTIONAL_TABLES = new Set(['tick_log']);

/**
 * The whole database as plain JSON: every row of every table, ids included,
 * so a restore puts back exactly what was there.
 * @param {import('better-sqlite3').Database} db
 */
export function exportState(db) {
  const tables = {};
  for (const table of TABLES) {
    tables[table] = db.prepare(`SELECT * FROM ${table} ORDER BY id`).all();
  }
  return {
    format: BACKUP_FORMAT,
    version: BACKUP_VERSION,
    exported_at: new Date().toISOString(),
    tables,
  };
}

/** @returns {Set<string>} the table's column names */
function columnsOf(db, table) {
  return new Set(db.prepare(`PRAGMA table_info(${table})`).all().map((c) => c.name));
}

function validate(backup) {
  if (!backup || typeof backup !== 'object' || Array.isArray(backup)) {
    throw badRequest('A backup must be a JSON object');
  }
  if (backup.format !== BACKUP_FORMAT) {
    throw badRequest(`Not a Groceries backup (expected "format": "${BACKUP_FORMAT}")`);
  }
  if (backup.version !== BACKUP_VERSION) {
    throw badRequest(`Unsupported backup version ${backup.version}; this server reads version ${BACKUP_VERSION}`);
  }
  const tables = backup.tables;
  if (!tables || typeof tables !== 'object') {
    throw badRequest('Backup has no "tables"');
  }
  for (const name of Object.keys(tables)) {
    if (!TABLES.includes(name)) throw badRequest(`Unknown table "${name}" in backup`);
  }
  for (const name of TABLES) {
    if (tables[name] === undefined && OPTIONAL_TABLES.has(name)) continue;
    if (!Array.isArray(tables[name])) throw badRequest(`Backup table "${name}" must be an array`);
    if (tables[name].some((row) => !row || typeof row !== 'object' || Array.isArray(row))) {
      throw badRequest(`Every row in "${name}" must be an object`);
    }
  }
  return tables;
}

/** Thrown inside the transaction to undo a dry run. */
class Rollback extends Error {}

/**
 * Replace the whole database with a backup, in one transaction.
 *
 * Nothing changes unless every row goes in, so a bad file leaves the current
 * state untouched. Rows keep their ids; columns the backup leaves out take
 * their defaults, and unknown columns are rejected.
 *
 * @param {import('better-sqlite3').Database} db
 * @param {object} backup - as produced by `exportState`
 * @param {object} [options]
 * @param {boolean} [options.dryRun] - check the backup, then roll back
 * @returns {{counts: Record<string, number>, previous: {recipeIds: number[], recurringIds: number[]}}}
 */
export function importState(db, backup, { dryRun = false } = {}) {
  const tables = validate(backup);
  const included = TABLES.filter((table) => tables[table]);

  const previous = {
    recipeIds: db.prepare('SELECT id FROM recipes').all().map((r) => r.id),
    recurringIds: db.prepare('SELECT id FROM recurring_items').all().map((r) => r.id),
  };

  const replace = db.transaction(() => {
    for (const table of [...included].reverse()) {
      db.prepare(`DELETE FROM ${table}`).run();
    }

    for (const table of included) {
      const allowed = columnsOf(db, table);
      const statements = new Map();

      tables[table].forEach((row, index) => {
        const columns = Object.keys(row);
        const unknown = columns.find((c) => !allowed.has(c));
        if (unknown) throw badRequest(`Unknown column "${unknown}" in ${table} row ${index + 1}`);
        if (columns.length === 0) throw badRequest(`Empty row in ${table} (row ${index + 1})`);

        const key = columns.join(',');
        if (!statements.has(key)) {
          const placeholders = columns.map((c) => `@${c}`).join(', ');
          statements.set(key, db.prepare(`INSERT INTO ${table} (${key}) VALUES (${placeholders})`));
        }

        try {
          statements.get(key).run(row);
        } catch (error) {
          if (error.code?.startsWith('SQLITE_')) {
            throw badRequest(`Could not restore ${table} row ${index + 1}: ${error.message}`);
          }
          throw error;
        }
      });
    }

    if (dryRun) throw new Rollback();
  });

  try {
    replace();
  } catch (error) {
    if (!(error instanceof Rollback)) throw error;
  }

  const counts = Object.fromEntries(included.map((t) => [t, tables[t].length]));
  return { counts, previous };
}

/**
 * Tell open apps about a restore using the events they already handle:
 * full-list replacements for categories and items, and per-record events for
 * recipes and recurring items.
 */
export function broadcastRestore(db, previous, changeId) {
  eventEmitter.emitChange(
    'categories-reordered',
    db.prepare('SELECT * FROM categories ORDER BY sort_order ASC').all(),
    changeId
  );

  previous.recipeIds.forEach((id) => eventEmitter.emitChange('recipe-deleted', { id }, changeId));
  const ingredients = db.prepare(SELECT_RECIPE_INGREDIENTS);
  db.prepare('SELECT * FROM recipes ORDER BY name ASC').all().forEach((recipe) => {
    eventEmitter.emitChange('recipe-created', { ...recipe, ingredients: ingredients.all(recipe.id) }, changeId);
  });

  previous.recurringIds.forEach((id) => eventEmitter.emitChange('recurring-deleted', { id }, changeId));
  db.prepare(SELECT_ALL_RECURRING).all()
    .forEach((recurring) => eventEmitter.emitChange('recurring-created', recurring, changeId));

  eventEmitter.emitChange('items-reordered', db.prepare(SELECT_ALL_ITEMS).all(), changeId);
}
