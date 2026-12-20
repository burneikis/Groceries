// Start the real backend against a fresh, throwaway database file.
import { mkdirSync, rmSync } from 'node:fs';
import { dirname } from 'node:path';

const dbPath = process.env.DATABASE_PATH;
if (!dbPath || process.env.E2E_RESET !== 'true') {
  throw new Error('start-backend.mjs is for the e2e suite only');
}

mkdirSync(dirname(dbPath), { recursive: true });
for (const suffix of ['', '-wal', '-shm']) {
  rmSync(`${dbPath}${suffix}`, { force: true });
}

await import('../../backend/src/server.js');
