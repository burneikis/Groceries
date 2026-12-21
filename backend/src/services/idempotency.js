import { getDatabase } from '../db/database.js';

/** How long a write's answer is kept for replays. Queues older than this are long gone. */
export const RETENTION_MS = 7 * 24 * 60 * 60 * 1000;

/** Prune old rows every this many recorded writes, so the table stays small. */
const PRUNE_EVERY = 200;

const WRITE_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

/** Only ids that look like a client's changeId are used as keys. */
const isChangeId = (value) => typeof value === 'string' && value.length > 0 && value.length <= 100;

let recordedSincePrune = 0;

/** Delete answers older than the retention window. */
export function pruneProcessedChanges(now = Date.now()) {
  getDatabase()
    .prepare('DELETE FROM processed_changes WHERE created_at < ?')
    .run(now - RETENTION_MS);
  recordedSincePrune = 0;
}

/**
 * Make every write that carries a `changeId` safe to retry.
 *
 * On a patchy connection a write often reaches the server but its answer
 * never reaches the phone. The phone then queues the write and sends it
 * again later. Without this, that second send would add a second item,
 * add a recipe's ingredients twice, and so on.
 *
 * The first answer to a changeId (any status below 500) is stored. A later
 * request with the same changeId gets that stored answer back, marked with
 * an `Idempotent-Replay` header, and the route does not run again, so
 * nothing is written or broadcast twice.
 *
 * Route handlers run synchronously against SQLite, so a second request with
 * the same id cannot start before the first has stored its answer.
 *
 * @type {import('express').RequestHandler}
 */
export function idempotency(req, res, next) {
  const changeId = req.body?.changeId;
  if (!WRITE_METHODS.has(req.method) || !isChangeId(changeId)) return next();

  const db = getDatabase();
  const previous = db
    .prepare('SELECT status, body FROM processed_changes WHERE change_id = ?')
    .get(changeId);

  if (previous) {
    res.setHeader('Idempotent-Replay', 'true');
    if (previous.body == null) return res.status(previous.status).end();
    return res
      .status(previous.status)
      .type('application/json')
      .send(previous.body);
  }

  const record = (status, body) => {
    if (status >= 500) return; // A server failure should be retried for real.
    try {
      db.prepare(`
        INSERT OR IGNORE INTO processed_changes (change_id, method, path, status, body, created_at)
        VALUES (?, ?, ?, ?, ?, ?)
      `).run(changeId, req.method, req.originalUrl, status, body, Date.now());
      if (++recordedSincePrune >= PRUNE_EVERY) pruneProcessedChanges();
    } catch (error) {
      console.error('Could not record processed change:', error);
    }
  };

  const json = res.json.bind(res);
  res.json = (body) => {
    record(res.statusCode, JSON.stringify(body ?? null));
    return json(body);
  };

  const send = res.send.bind(res);
  res.send = (body) => {
    // res.json calls res.send with a string; only record bodiless answers here.
    if (res.statusCode === 204 || body === undefined) record(res.statusCode, null);
    return send(body);
  };

  next();
}

export default idempotency;
