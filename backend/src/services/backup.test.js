import Database from 'better-sqlite3';
import { copyFileSync, existsSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { closeDatabase, getDatabase, initializeDatabase } from '../db/database.js';
import { seedCategories } from '../db/seed.js';
import { silenceConsole } from '../test/helpers.js';
import {
  backupConfig,
  backupName,
  createBackup,
  listBackups,
  pruneBackups,
  readBackupFile,
  resolveBackup,
  runScheduledBackup,
  startBackupSchedule,
} from './backup.js';

let work;
let backups;
let dbPath;

/** A real database file in WAL mode, like the one the server uses. */
function openFileDatabase() {
  closeDatabase();
  initializeDatabase(dbPath);
  seedCategories();
  return getDatabase();
}

const addItem = (db, name) => db.prepare('INSERT INTO items (name) VALUES (?)').run(name);
const itemNames = (path) => {
  const db = new Database(path, { readonly: true });
  try {
    return db.prepare('SELECT name FROM items ORDER BY id').all().map((r) => r.name);
  } finally {
    db.close();
  }
};

beforeEach(() => {
  silenceConsole();
  work = mkdtempSync(join(tmpdir(), 'groceries-backup-'));
  backups = join(work, 'backups');
  dbPath = join(work, 'grocery.db');
});

afterEach(() => {
  closeDatabase();
  rmSync(work, { recursive: true, force: true });
  vi.useRealTimers();
});

describe('backupConfig', () => {
  it('defaults to a backups folder next to the database, daily, keeping 14', () => {
    expect(backupConfig({}, './data/grocery.db')).toEqual({
      dir: resolve('./data/backups'),
      intervalHours: 24,
      keep: 14,
    });
  });

  it('reads BACKUP_DIR, BACKUP_INTERVAL_HOURS and BACKUP_KEEP', () => {
    expect(backupConfig({ BACKUP_DIR: '/mnt/nas', BACKUP_INTERVAL_HOURS: '6', BACKUP_KEEP: '30' }, 'x.db'))
      .toEqual({ dir: '/mnt/nas', intervalHours: 6, keep: 30 });
  });

  it('treats 0 hours as off and ignores nonsense', () => {
    expect(backupConfig({ BACKUP_INTERVAL_HOURS: '0' }, 'x.db').intervalHours).toBe(0);
    expect(backupConfig({ BACKUP_INTERVAL_HOURS: 'often', BACKUP_KEEP: '-3' }, 'x.db'))
      .toMatchObject({ intervalHours: 24, keep: 14 });
    expect(backupConfig({ BACKUP_KEEP: '0' }, 'x.db').keep).toBe(1);
  });

  it('has no folder for an in-memory database unless one is given', () => {
    expect(backupConfig({}, ':memory:').dir).toBeNull();
    expect(backupConfig({ BACKUP_DIR: '/b' }, ':memory:').dir).toBe('/b');
  });
});

describe('createBackup', () => {
  it('includes changes still in the WAL, which copying the .db file misses', async () => {
    const db = openFileDatabase();
    db.pragma('wal_autocheckpoint = 0');
    addItem(db, 'milk');
    addItem(db, 'bread');

    // What a plain `cp grocery.db` would get while the app runs.
    const rawCopy = join(work, 'raw-copy.db');
    copyFileSync(dbPath, rawCopy);
    const raw = new Database(rawCopy, { readonly: true });
    const rawHasMilk = raw.prepare("SELECT count(*) AS n FROM sqlite_master WHERE name = 'items'").get().n > 0
      && raw.prepare("SELECT count(*) AS n FROM items WHERE name = 'milk'").get().n > 0;
    raw.close();
    expect(rawHasMilk).toBe(false);

    const { created, backup } = await createBackup(db, { dir: backups });
    expect(created).toBe(true);
    expect(itemNames(join(backups, backup.name))).toEqual(['milk', 'bread']);
  });

  it('writes a complete, healthy file and leaves no temp file', async () => {
    const db = openFileDatabase();
    addItem(db, 'eggs');
    const { backup } = await createBackup(db, { dir: backups, label: 'manual' });

    expect(backup.name).toMatch(/^grocery-\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}-\d{3}Z-manual\.db$/);
    expect(backup.label).toBe('manual');
    expect(backup.size).toBeGreaterThan(0);
    expect(readdirSync(backups)).toEqual([backup.name]);

    const copy = new Database(join(backups, backup.name), { readonly: true });
    expect(copy.pragma('integrity_check', { simple: true })).toBe('ok');
    expect(copy.pragma('journal_mode', { simple: true })).toBe('delete');
    copy.close();
    expect(readdirSync(backups)).toEqual([backup.name]);
  });

  it('skips when nothing changed since the newest backup, if asked', async () => {
    const db = openFileDatabase();
    addItem(db, 'tea');
    expect((await createBackup(db, { dir: backups, onlyIfChanged: true })).created).toBe(true);

    const again = await createBackup(db, { dir: backups, onlyIfChanged: true });
    expect(again).toMatchObject({ created: false });
    expect(again.reason).toMatch(/No changes since grocery-/);

    db.prepare("UPDATE items SET checked = 1 WHERE name = 'tea'").run();
    expect((await createBackup(db, { dir: backups, onlyIfChanged: true })).created).toBe(true);
    expect(listBackups(backups)).toHaveLength(2);
  });

  it('always backs up when not asked to skip', async () => {
    const db = openFileDatabase();
    await createBackup(db, { dir: backups });
    await createBackup(db, { dir: backups });
    expect(listBackups(backups)).toHaveLength(2);
  });

  it('works for an in-memory database too', async () => {
    closeDatabase();
    initializeDatabase(':memory:');
    seedCategories();
    addItem(getDatabase(), 'rice');
    const { backup } = await createBackup(getDatabase(), { dir: backups });
    expect(itemNames(join(backups, backup.name))).toEqual(['rice']);
  });
});

describe('listing, finding and pruning', () => {
  const stamp = (day) => new Date(`2026-12-${String(day).padStart(2, '0')}T03:00:00.000Z`);

  async function makeDays(db, days) {
    for (const day of days) await createBackup(db, { dir: backups, now: stamp(day) });
  }

  it('lists newest first and ignores other files', async () => {
    const db = openFileDatabase();
    await makeDays(db, [1, 3, 2]);
    writeFileSync(join(backups, 'notes.txt'), 'hi');
    writeFileSync(join(backups, `${backupName(stamp(9))}.tmp`), 'half written');

    const list = listBackups(backups);
    expect(list.map((b) => b.createdAt)).toEqual([
      '2026-12-03T03:00:00.000Z', '2026-12-02T03:00:00.000Z', '2026-12-01T03:00:00.000Z',
    ]);
  });

  it('returns an empty list for a missing folder', () => {
    expect(listBackups(join(work, 'nope'))).toEqual([]);
    expect(listBackups(null)).toEqual([]);
  });

  it('keeps only the newest ones', async () => {
    const db = openFileDatabase();
    await makeDays(db, [1, 2, 3, 4, 5]);
    const removed = pruneBackups(backups, 2);

    expect(removed).toHaveLength(3);
    expect(listBackups(backups).map((b) => b.createdAt.slice(0, 10))).toEqual(['2026-12-05', '2026-12-04']);
  });

  it('finds a backup by name or "latest", and nothing outside the folder', async () => {
    const db = openFileDatabase();
    await makeDays(db, [1, 2]);
    const [newest, older] = listBackups(backups);

    expect(resolveBackup(backups, 'latest').name).toBe(newest.name);
    expect(resolveBackup(backups, older.name).path).toBe(join(backups, older.name));
    expect(() => resolveBackup(backups, '../grocery.db')).toThrow(/No backup named/);
    expect(() => resolveBackup(join(work, 'empty'), 'latest')).toThrow(/no backups yet/);
  });
});

describe('readBackupFile', () => {
  it('reads every table as a restorable backup', async () => {
    const db = openFileDatabase();
    addItem(db, 'apples');
    const { backup } = await createBackup(db, { dir: backups });

    const contents = readBackupFile(join(backups, backup.name));
    expect(contents).toMatchObject({ format: 'groceries-backup', version: 1 });
    expect(contents.tables.items.map((i) => i.name)).toEqual(['apples']);
    expect(contents.tables.categories).toHaveLength(10);
  });

  it('gives empty tables for ones an older database did not have', () => {
    const old = join(work, 'old.db');
    const db = new Database(old);
    db.exec('CREATE TABLE categories (id INTEGER PRIMARY KEY, name TEXT, sort_order INTEGER)');
    db.exec("INSERT INTO categories VALUES (1, 'Fruit', 1)");
    db.close();

    const contents = readBackupFile(old);
    expect(contents.tables.categories).toEqual([{ id: 1, name: 'Fruit', sort_order: 1 }]);
    expect(contents.tables.recurring_items).toEqual([]);
  });

  it('refuses a file that is not a database', () => {
    const junk = join(work, 'junk.db');
    writeFileSync(junk, 'definitely not sqlite, just some text that is long enough');
    expect(() => readBackupFile(junk)).toThrow(/Could not read backup/);
  });
});

describe('restoring by swapping the file (server stopped)', () => {
  it('a backup copied over the database opens as the old state', async () => {
    const db = openFileDatabase();
    addItem(db, 'before');
    const { backup } = await createBackup(db, { dir: backups });
    addItem(db, 'after');
    closeDatabase();

    // The README's steps: remove the WAL files, copy the backup in, start.
    rmSync(`${dbPath}-wal`, { force: true });
    rmSync(`${dbPath}-shm`, { force: true });
    copyFileSync(join(backups, backup.name), dbPath);

    initializeDatabase(dbPath);
    expect(getDatabase().prepare('SELECT name FROM items').all().map((r) => r.name)).toEqual(['before']);
  });
});

describe('scheduled backups', () => {
  it('backs up, skips when unchanged, and prunes', async () => {
    const db = openFileDatabase();
    const config = { dir: backups, intervalHours: 24, keep: 2 };
    const log = { log: vi.fn(), error: vi.fn() };

    for (const name of ['a', 'b', 'c']) {
      addItem(db, name);
      expect((await runScheduledBackup(db, config, log)).created).toBe(true);
    }
    expect((await runScheduledBackup(db, config, log)).created).toBe(false);

    expect(listBackups(backups)).toHaveLength(2);
    expect(itemNames(join(backups, listBackups(backups)[0].name))).toEqual(['a', 'b', 'c']);
    expect(log.log).toHaveBeenCalledWith(expect.stringMatching(/^Old backups removed: grocery-/));
    expect(log.error).not.toHaveBeenCalled();
  });

  it('logs a failure instead of crashing the server', async () => {
    const db = openFileDatabase();
    const blocked = join(work, 'a-file');
    writeFileSync(blocked, 'not a folder');
    const log = { log: vi.fn(), error: vi.fn() };

    const result = await runScheduledBackup(db, { dir: join(blocked, 'backups'), keep: 3 }, log);
    expect(result.created).toBe(false);
    expect(log.error).toHaveBeenCalledWith('Backup failed:', expect.any(Error));
  });

  // The backup itself is async, so wait for it to land after each timer fires.
  const expectBackups = (count) => vi.waitFor(() => expect(listBackups(backups)).toHaveLength(count));

  it('runs soon after start and then on the interval', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
    const db = openFileDatabase();
    const log = { log: vi.fn(), error: vi.fn() };
    const stop = startBackupSchedule(() => db, { dir: backups, intervalHours: 1, keep: 5 }, log);

    expect(existsSync(backups)).toBe(false);
    await vi.advanceTimersByTimeAsync(5_000);
    await expectBackups(1);

    addItem(db, 'later');
    await vi.advanceTimersByTimeAsync(60 * 60 * 1000);
    await expectBackups(2);

    stop();
    addItem(db, 'after stop');
    await vi.advanceTimersByTimeAsync(2 * 60 * 60 * 1000);
    await new Promise((r) => setImmediate(r));
    expect(listBackups(backups)).toHaveLength(2);
    expect(log.error).not.toHaveBeenCalled();
  });

  it('does nothing when turned off', () => {
    const log = { log: vi.fn(), error: vi.fn() };
    const stop = startBackupSchedule(() => null, { dir: backups, intervalHours: 0, keep: 5 }, log);
    expect(log.log).toHaveBeenCalledWith('Automatic backups are off');
    stop();
  });
});
