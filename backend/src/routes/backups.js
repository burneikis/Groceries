import express from 'express';
import { getDatabase } from '../db/database.js';
import { createBackup, listBackups, pruneBackups, readBackupFile, resolveBackup } from '../services/backup.js';
import { broadcastRestore, importState } from '../services/state.js';
import { ApiError, handler } from '../utils/http.js';

/**
 * Database backups made by the server (see services/backup.js).
 *
 * @param {() => {dir: string|null, keep: number}} getConfig
 */
export function createBackupsRouter(getConfig) {
  const router = express.Router();

  const folder = () => {
    const { dir } = getConfig();
    if (!dir) throw new ApiError(503, 'Backups are not set up (no BACKUP_DIR and no database file)');
    return dir;
  };

  /**
   * GET /api/backups
   * Backups, newest first: name, createdAt, label, size (bytes).
   */
  router.get('/', handler('listing backups', (req, res) => {
    const dir = folder();
    res.json({ dir, keep: getConfig().keep, backups: listBackups(dir) });
  }));

  /**
   * POST /api/backups
   * Make a backup now, even if nothing changed since the last one.
   */
  router.post('/', handler('creating a backup', async (req, res) => {
    const dir = folder();
    const { backup } = await createBackup(getDatabase(), { dir, label: 'manual' });
    pruneBackups(dir, getConfig().keep);
    res.status(201).json(backup);
  }));

  /**
   * POST /api/backups/:name/restore[?dry_run=true]
   * :name is a backup's name or "latest".
   * Saves the current database as a "before-restore" backup, then replaces
   * everything with the backup in one transaction and tells open apps, the
   * same way PUT /api/state does. With dry_run the backup is only checked.
   */
  router.post('/:name/restore', handler('restoring a backup', async (req, res) => {
    const dir = folder();
    const db = getDatabase();
    const dryRun = req.query.dry_run === 'true';
    const source = resolveBackup(dir, req.params.name);
    const backup = readBackupFile(source.path);

    if (dryRun) {
      const { counts } = importState(db, backup, { dryRun: true });
      return res.json({ restored: false, dryRun, from: source.name, counts });
    }

    // So a wrong restore can be undone with another restore.
    const { backup: saved } = await createBackup(db, { dir, label: 'before-restore' });
    const { counts, previous } = importState(db, backup);
    broadcastRestore(db, previous, req.body?.changeId);
    // Prune after, never before: the backup being restored must survive.
    pruneBackups(dir, getConfig().keep);

    res.json({ restored: true, dryRun, from: source.name, savedCurrentAs: saved.name, counts });
  }));

  return router;
}
