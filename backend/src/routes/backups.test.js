import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { listBackups } from '../services/backup.js';
import { captureEvents, createTestApp, destroyTestApp, silenceConsole } from '../test/helpers.js';

let app;
let dir;

beforeEach(() => {
  silenceConsole();
  dir = mkdtempSync(join(tmpdir(), 'groceries-backups-route-'));
  app = createTestApp({ backup: { dir, intervalHours: 0, keep: 5 } });
});

afterEach(() => {
  destroyTestApp();
  rmSync(dir, { recursive: true, force: true });
  vi.restoreAllMocks();
});

const items = async () => (await request(app).get('/api/items')).body.map((i) => i.name).sort();
const add = (name) => request(app).post('/api/items').send({ name });

describe('GET /api/backups', () => {
  it('lists nothing at first', async () => {
    const res = await request(app).get('/api/backups');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ dir, keep: 5, backups: [] });
  });

  it('says backups are not set up when there is no folder', async () => {
    app = createTestApp();
    const res = await request(app).get('/api/backups');
    expect(res.status).toBe(503);
    expect(res.body.error).toMatch(/not set up/);
  });
});

describe('POST /api/backups', () => {
  it('makes a backup now', async () => {
    const res = await request(app).post('/api/backups');
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ label: 'manual' });
    expect(listBackups(dir).map((b) => b.name)).toEqual([res.body.name]);
  });

  it('keeps no more than the limit', async () => {
    for (let i = 0; i < 7; i++) await request(app).post('/api/backups');
    expect(listBackups(dir)).toHaveLength(5);
  });
});

describe('POST /api/backups/:name/restore', () => {
  it('puts back a backup and saves the current state first', async () => {
    await add('Milk');
    const backup = (await request(app).post('/api/backups')).body;
    await add('Cheese');
    await request(app).post('/api/categories').send({ name: 'Spices' });

    const res = await request(app).post(`/api/backups/${backup.name}/restore`);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ restored: true, from: backup.name, counts: { items: 1, categories: 10 } });
    expect(res.body.savedCurrentAs).toMatch(/-before-restore\.db$/);
    expect(await items()).toEqual(['Milk']);

    // The saved copy undoes the restore.
    const undo = await request(app).post(`/api/backups/${res.body.savedCurrentAs}/restore`);
    expect(undo.status).toBe(200);
    expect(await items()).toEqual(['Cheese', 'Milk']);
    expect((await request(app).get('/api/categories')).body.map((c) => c.name)).toContain('Spices');
  });

  it('restores "latest"', async () => {
    await add('Bread');
    await request(app).post('/api/backups');
    await request(app).delete('/api/items/1');

    const res = await request(app).post('/api/backups/latest/restore');
    expect(res.status).toBe(200);
    expect(await items()).toEqual(['Bread']);
  });

  it('tells open apps', async () => {
    await add('Eggs');
    const backup = (await request(app).post('/api/backups')).body;
    await add('Jam');

    const { events } = await captureEvents(() =>
      request(app).post(`/api/backups/${backup.name}/restore`).send({ changeId: 'restore-backup-1' }));

    expect(events[0]).toMatchObject({ type: 'categories-reordered', changeId: 'restore-backup-1' });
    expect(events.at(-1).type).toBe('items-reordered');
    expect(events.at(-1).data.map((i) => i.name)).toEqual(['Eggs']);
  });

  it('only checks on a dry run', async () => {
    await add('Tea');
    const backup = (await request(app).post('/api/backups')).body;
    await add('Coffee');

    const res = await request(app).post(`/api/backups/${backup.name}/restore?dry_run=true`);
    expect(res.body).toMatchObject({ restored: false, dryRun: true, counts: { items: 1 } });
    expect(await items()).toEqual(['Coffee', 'Tea']);
    expect(listBackups(dir)).toHaveLength(1);
  });

  it('404s for an unknown backup, and for paths outside the folder', async () => {
    expect((await request(app).post('/api/backups/grocery-nope.db/restore')).status).toBe(404);
    expect((await request(app).post('/api/backups/latest/restore')).status).toBe(404);
    expect((await request(app).post(`/api/backups/${encodeURIComponent('../x.db')}/restore`)).status).toBe(404);
  });
});
