import express from 'express';
import { getDatabase } from '../db/database.js';
import { broadcastRestore, exportState, importState } from '../services/state.js';
import { handler } from '../utils/http.js';

const router = express.Router();

/**
 * GET /api/state
 * The whole database as one JSON backup (every table, ids included).
 */
router.get('/', handler('exporting state', (req, res) => {
  res.json(exportState(getDatabase()));
}));

/**
 * PUT /api/state[?dry_run=true]
 * Body: a backup from GET /api/state.
 * Replaces everything in one transaction, then tells open apps. With
 * dry_run the backup is checked and rolled back, so nothing changes.
 */
router.put('/', handler('importing state', (req, res) => {
  const db = getDatabase();
  const dryRun = req.query.dry_run === 'true';
  const { counts, previous } = importState(db, req.body, { dryRun });

  if (!dryRun) {
    broadcastRestore(db, previous, req.body.changeId);
  }
  res.json({ restored: !dryRun, dryRun, counts });
}));

export default router;
