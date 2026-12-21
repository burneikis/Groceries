import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  captureEvents,
  createTestApp,
  destroyTestApp,
  getDatabase,
  silenceConsole,
} from '../test/helpers.js';
import { RETENTION_MS, pruneProcessedChanges } from './idempotency.js';

let app;

beforeEach(() => {
  silenceConsole();
  app = createTestApp();
});

afterEach(() => {
  destroyTestApp();
  vi.restoreAllMocks();
});

const count = (sql) => getDatabase().prepare(sql).get().n;

describe('retried writes (same changeId)', () => {
  it('adds an item once when the phone sends it twice', async () => {
    // The first answer was lost on the way back, so the phone tries again.
    const first = await request(app).post('/api/items').send({ name: 'Milk', changeId: 'c-1' });
    const second = await request(app).post('/api/items').send({ name: 'Milk', changeId: 'c-1' });

    expect(first.status).toBe(201);
    expect(second.status).toBe(201);
    expect(second.body).toEqual(first.body);
    expect(second.headers['idempotent-replay']).toBe('true');
    expect(count('SELECT COUNT(*) AS n FROM items')).toBe(1);
  });

  it('does not broadcast the retried write a second time', async () => {
    await request(app).post('/api/items').send({ name: 'Milk', changeId: 'c-1' });
    const { events } = await captureEvents(() =>
      request(app).post('/api/items').send({ name: 'Milk', changeId: 'c-1' })
    );
    expect(events).toEqual([]);
  });

  it('adds a recipe\'s ingredients once when add-to-list is retried', async () => {
    const recipe = await request(app).post('/api/recipes').send({
      name: 'Pasta',
      ingredients: [{ name: 'Spaghetti' }, { name: 'Tomatoes' }],
    });
    const send = () =>
      request(app).post(`/api/recipes/${recipe.body.id}/add-to-list`).send({ changeId: 'add-1' });

    await send();
    await send();

    expect(count('SELECT COUNT(*) AS n FROM items')).toBe(2);
  });

  it('replays a 204 answer without a body', async () => {
    const item = await request(app).post('/api/items').send({ name: 'Milk' });
    const del = () => request(app).delete(`/api/items/${item.body.id}`).send({ changeId: 'd-1' });

    expect((await del()).status).toBe(204);
    const again = await del();
    expect(again.status).toBe(204);
    expect(again.headers['idempotent-replay']).toBe('true');
  });

  it('replays a refusal too, so a retry cannot slip past it', async () => {
    const first = await request(app).post('/api/items').send({ name: ' ', changeId: 'bad-1' });
    const second = await request(app).post('/api/items').send({ name: ' ', changeId: 'bad-1' });
    expect(first.status).toBe(400);
    expect(second.status).toBe(400);
    expect(second.body).toEqual(first.body);
  });

  it('runs writes with different changeIds, and writes with none, as usual', async () => {
    await request(app).post('/api/items').send({ name: 'Milk', changeId: 'a' });
    await request(app).post('/api/items').send({ name: 'Milk', changeId: 'b' });
    await request(app).post('/api/items').send({ name: 'Milk' });
    await request(app).post('/api/items').send({ name: 'Milk' });
    expect(count('SELECT COUNT(*) AS n FROM items')).toBe(4);
  });

  it('does not keep server failures, so the retry runs for real', async () => {
    const db = getDatabase();
    const prepare = db.prepare.bind(db);
    const spy = vi.spyOn(db, 'prepare').mockImplementation((sql) => {
      if (sql.includes('INSERT INTO items')) throw new Error('disk I/O error');
      return prepare(sql);
    });
    const failed = await request(app).post('/api/items').send({ name: 'Milk', changeId: 'c-5' });
    expect(failed.status).toBe(500);
    spy.mockRestore();

    const retried = await request(app).post('/api/items').send({ name: 'Milk', changeId: 'c-5' });
    expect(retried.status).toBe(201);
    expect(count('SELECT COUNT(*) AS n FROM items')).toBe(1);
  });

  it('ignores reads', async () => {
    await request(app).get('/api/items').send();
    expect(count('SELECT COUNT(*) AS n FROM processed_changes')).toBe(0);
  });

  it('forgets answers older than the retention window', async () => {
    await request(app).post('/api/items').send({ name: 'Milk', changeId: 'old' });
    pruneProcessedChanges(Date.now() + RETENTION_MS + 1000);
    expect(count('SELECT COUNT(*) AS n FROM processed_changes')).toBe(0);
  });
});

describe('editing an item from an older copy', () => {
  const newItem = async () =>
    (await request(app).post('/api/items').send({ name: 'Milk', amount: '1', category_id: 8 })).body;

  it('keeps another phone\'s newer change to a field this phone did not touch', async () => {
    const item = await newItem();
    const base = { name: 'Milk', description: null, amount: '1', category_id: 8 };

    // Phone B moves the milk to another aisle.
    await request(app).put(`/api/items/${item.id}`).send({ name: 'Milk', amount: '1', category_id: 1 });

    // Phone A, offline earlier, changed only the amount.
    const res = await request(app)
      .put(`/api/items/${item.id}`)
      .send({ name: 'Milk', amount: '2', category_id: 8, base });

    expect(res.body).toMatchObject({ name: 'Milk', amount: '2', category_id: 1 });
  });

  it('still applies every field when no base is sent', async () => {
    const item = await newItem();
    await request(app).put(`/api/items/${item.id}`).send({ name: 'Milk', amount: '1', category_id: 1 });
    const res = await request(app)
      .put(`/api/items/${item.id}`)
      .send({ name: 'Milk', amount: '2', category_id: 8 });
    expect(res.body).toMatchObject({ amount: '2', category_id: 8 });
  });

  it('treats blank and missing values as the same when comparing', async () => {
    const item = await newItem();
    await request(app).put(`/api/items/${item.id}`).send({ name: 'Milk', description: 'Oat', amount: '1', category_id: 8 });
    const res = await request(app)
      .put(`/api/items/${item.id}`)
      .send({ name: 'Milk', description: '', amount: '3', category_id: 8, base: { name: 'Milk', amount: '1', category_id: 8 } });
    expect(res.body).toMatchObject({ description: 'Oat', amount: '3' });
  });
});
