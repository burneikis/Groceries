import Database from 'better-sqlite3';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, renameSync, rmSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { notFound, badRequest } from '../utils/http.js';
import { BACKUP_FORMAT, BACKUP_VERSION, OPTIONAL_TABLES, TABLES } from './state.js';

/**
 * Database backups: consistent copies of the SQLite file, made by the server
 * itself on a timer, kept in a folder next to the database, and restorable
 * while the app keeps running.
 *
 * A backup is an ordinary SQLite file, so it can also be put back by hand
 * (stop the server, copy it over the database) or opened with `sqlite3`.
 */

const NAME_PATTERN = /^grocery-(\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}-\d{3}Z)(?:-([a-z]+(?:-[a-z]+)*))?\.db$/;

const DEFAULT_INTERVAL_HOURS = 24;
const DEFAULT_KEEP = 14;

/**
 * Read backup settings from the environment.
 * @param {NodeJS.ProcessEnv} env
 * @param {string} databasePath
 */
export function backupConfig(env, databasePath) {
  const number = (value, fallback) => {
    if (value === undefined || value === '') return fallback;
    const parsed = Number(value);
    return Number.isFinite(parsed) && parsed >= 0 ? parsed : fallback;
  };
  const inMemory = !databasePath || databasePath === ':memory:';
  return {
    dir: env.BACKUP_DIR || (inMemory ? null : join(dirname(resolve(databasePath)), 'backups')),
    intervalHours: number(env.BACKUP_INTERVAL_HOURS, DEFAULT_INTERVAL_HOURS),
    keep: Math.max(1, Math.floor(number(env.BACKUP_KEEP, DEFAULT_KEEP))),
  };
}

/** `grocery-2026-12-25T03-00-00-000Z[-label].db` */
export function backupName(date = new Date(), label) {
  const stamp = date.toISOString().replace(/[:.]/g, '-');
  return `grocery-${stamp}${label ? `-${label}` : ''}.db`;
}

function parseName(name) {
  const match = NAME_PATTERN.exec(name);
  if (!match) return null;
  const [date, time] = match[1].split('T');
  const [h, m, s, ms] = time.replace('Z', '').split('-');
  return { createdAt: new Date(`${date}T${h}:${m}:${s}.${ms}Z`), label: match[2] ?? null };
}

/**
 * Backups in a folder, newest first. Files that don't look like backups
 * (including half-written `.tmp` files) are ignored.
 * @param {string} dir
 */
export function listBackups(dir) {
  if (!dir || !existsSync(dir)) return [];
  return readdirSync(dir)
    .map((name) => ({ name, parsed: parseName(name) }))
    .filter(({ parsed }) => parsed)
    .map(({ name, parsed }) => ({
      name,
      createdAt: parsed.createdAt.toISOString(),
      label: parsed.label,
      size: statSync(join(dir, name)).size,
    }))
    .sort((a, b) => (a.name < b.name ? 1 : a.name > b.name ? -1 : 0));
}

/**
 * The path of one backup, by name or "latest". Only names from `listBackups`
 * are accepted, so a request can't reach other files.
 */
export function resolveBackup(dir, name) {
  const backups = listBackups(dir);
  const found = name === 'latest' ? backups[0] : backups.find((b) => b.name === name);
  if (!found) {
    throw notFound(name === 'latest' ? 'There are no backups yet' : `No backup named "${name}"`);
  }
  return { ...found, path: join(dir, found.name) };
}

/** Every table's rows, from a database that may predate the newest tables. */
function readTables(db) {
  const existing = new Set(
    db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all().map((t) => t.name)
  );
  const tables = {};
  for (const table of TABLES) {
    if (existing.has(table)) tables[table] = db.prepare(`SELECT * FROM ${table} ORDER BY id`).all();
    else if (!OPTIONAL_TABLES.has(table)) tables[table] = [];
  }
  return tables;
}

/** A fingerprint of everything in the database, to skip backups when nothing changed. */
function fingerprint(db) {
  return createHash('sha256').update(JSON.stringify(readTables(db))).digest('hex');
}

function openReadOnly(path) {
  return new Database(path, { readonly: true, fileMustExist: true });
}

/**
 * Read a backup file as a `PUT /api/state` style backup, ready for
 * `importState`. Fails if the file isn't a healthy SQLite database.
 * @param {string} path
 */
export function readBackupFile(path) {
  let db;
  try {
    db = openReadOnly(path);
    const check = db.pragma('quick_check', { simple: true });
    if (check !== 'ok') throw badRequest(`Backup ${path} is damaged: ${check}`);
    return {
      format: BACKUP_FORMAT,
      version: BACKUP_VERSION,
      exported_at: new Date().toISOString(),
      tables: readTables(db),
    };
  } catch (error) {
    if (error.status) throw error;
    throw badRequest(`Could not read backup: ${error.message}`);
  } finally {
    db?.close();
  }
}

/**
 * Copy the live database to a new backup file.
 *
 * Uses SQLite's online backup (via better-sqlite3), which takes a consistent
 * snapshot even while the app writes, WAL included; copying grocery.db with
 * `cp` can miss recent changes that are still in grocery.db-wal. The copy is
 * written to a temp file, checked, then renamed, so a crash never leaves a
 * half-written file that looks like a backup.
 *
 * @param {import('better-sqlite3').Database} db
 * @param {object} options
 * @param {string} options.dir
 * @param {string} [options.label] - e.g. "manual", "before-restore"
 * @param {boolean} [options.onlyIfChanged] - skip when the newest backup already matches
 * @param {Date} [options.now]
 * @returns {Promise<{created: boolean, backup?: object, reason?: string}>}
 */
export async function createBackup(db, { dir, label, onlyIfChanged = false, now = new Date() }) {
  if (!dir) throw new Error('No backup folder configured');
  mkdirSync(dir, { recursive: true });

  if (onlyIfChanged) {
    const newest = listBackups(dir)[0];
    if (newest) {
      let unchanged = false;
      let previous;
      try {
        previous = openReadOnly(join(dir, newest.name));
        unchanged = fingerprint(previous) === fingerprint(db);
      } catch {
        // Unreadable newest backup: make a fresh one.
      } finally {
        previous?.close();
      }
      if (unchanged) return { created: false, reason: `No changes since ${newest.name}` };
    }
  }

  let name = backupName(now, label);
  // Two backups in the same millisecond (e.g. in tests): nudge the stamp.
  while (existsSync(join(dir, name))) {
    now = new Date(now.getTime() + 1);
    name = backupName(now, label);
  }
  const path = join(dir, name);
  const tmp = `${path}.tmp`;

  try {
    await db.backup(tmp);
    const copy = new Database(tmp, { fileMustExist: true });
    try {
      // The copy inherits WAL mode. Switch it to a plain rollback journal so
      // the backup is one self-contained file that can be copied or opened
      // without -wal and -shm files appearing next to it.
      copy.pragma('journal_mode = DELETE');
      const check = copy.pragma('quick_check', { simple: true });
      if (check !== 'ok') throw new Error(`Backup failed its check: ${check}`);
    } finally {
      copy.close();
    }
    renameSync(tmp, path);
  } catch (error) {
    for (const leftover of [tmp, `${tmp}-wal`, `${tmp}-shm`, `${tmp}-journal`]) rmSync(leftover, { force: true });
    throw error;
  }

  return { created: true, backup: listBackups(dir).find((b) => b.name === name) };
}

/**
 * Delete all but the newest `keep` backups.
 * @returns {string[]} the names deleted
 */
export function pruneBackups(dir, keep) {
  const old = listBackups(dir).slice(keep);
  for (const backup of old) rmSync(join(dir, backup.name), { force: true });
  return old.map((b) => b.name);
}

/**
 * Back up now if anything changed, then keep only the newest backups.
 * Never throws: a failed backup is logged and the app carries on.
 */
export async function runScheduledBackup(db, config, log = console) {
  try {
    const result = await createBackup(db, { dir: config.dir, onlyIfChanged: true });
    const pruned = pruneBackups(config.dir, config.keep);
    if (result.created) log.log(`Backup saved: ${join(config.dir, result.backup.name)}`);
    if (pruned.length) log.log(`Old backups removed: ${pruned.join(', ')}`);
    return result;
  } catch (error) {
    log.error('Backup failed:', error);
    return { created: false, reason: error.message };
  }
}

/**
 * Back up once now, then every `intervalHours`. Returns a function that
 * stops the timer. The timer doesn't keep the process alive on shutdown.
 */
export function startBackupSchedule(getDb, config, log = console) {
  if (!config.dir || !config.intervalHours) {
    log.log('Automatic backups are off');
    return () => {};
  }
  log.log(`Automatic backups every ${config.intervalHours}h to ${config.dir} (keeping ${config.keep})`);

  const tick = () => runScheduledBackup(getDb(), config, log);
  const first = setTimeout(tick, 5_000);
  const timer = setInterval(tick, config.intervalHours * 60 * 60 * 1000);
  first.unref?.();
  timer.unref?.();
  return () => {
    clearTimeout(first);
    clearInterval(timer);
  };
}
