import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { captureEvents, createTestApp, destroyTestApp, silenceConsole } from '../test/helpers.js';

let app;

beforeEach(() => {
  silenceConsole();
  app = createTestApp();
});

afterEach(() => {
  destroyTestApp();
  vi.restoreAllMocks();
});

/** A list with a recipe item, a ticked item, a recurring item and plan history. */
async function seed() {
  const recipe = (await request(app).post('/api/recipes').send({
    name: 'Pancakes',
    is_regular: true,
    ingredients: [{ name: 'flour', amount: '2 cups', category_id: 4 }, { name: 'eggs', amount: '2' }],
  })).body;
  await request(app).post('/api/recurring').send({ name: 'Milk', amount: '2L', category_id: 8 });
  await request(app).post('/api/mealplan/confirm').send({ recipeIds: [recipe.id], recurringItemIds: [1] });
  const bread = (await request(app).post('/api/items').send({ name: 'Bread', category_id: 3 })).body;
  await request(app).patch(`/api/items/${bread.id}/check`).send({ checked: true });
  return { recipe, bread };
}

const exportState = async () => (await request(app).get('/api/state')).body;
const importState = (body, query = '') => request(app).put(`/api/state${query}`).send(body);

describe('GET /api/state', () => {
  it('exports every table with a format marker', async () => {
    await seed();
    const backup = await exportState();

    expect(backup).toMatchObject({ format: 'groceries-backup', version: 1 });
    expect(Object.keys(backup.tables).sort()).toEqual([
      'categories', 'item_category_mappings', 'items', 'recipe_ingredients',
      'recipe_plan_history', 'recipes', 'recurring_items', 'tick_log',
    ]);
    expect(backup.tables.categories).toHaveLength(10);
    expect(backup.tables.items).toHaveLength(4);
    expect(backup.tables.recipe_plan_history).toHaveLength(1);
    expect(backup.tables.items.find((i) => i.name === 'flour')).toMatchObject({ recipe_name: 'Pancakes' });
  });
});

describe('PUT /api/state', () => {
  it('restores exactly what was exported, ids and all', async () => {
    const { recipe, bread } = await seed();
    const backup = await exportState();

    // Change things after the backup.
    await request(app).delete(`/api/items/${bread.id}`);
    await request(app).delete(`/api/recipes/${recipe.id}`);
    await request(app).post('/api/items').send({ name: 'Cheese' });
    await request(app).post('/api/categories').send({ name: 'Spices' });

    const res = await importState(backup);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ restored: true, counts: { items: 4, recipes: 1, categories: 10 } });

    const after = await exportState();
    expect(after.tables).toEqual(backup.tables);
  });

  it('tells open apps with events they already handle', async () => {
    await seed();
    const backup = await exportState();
    await request(app).post('/api/recipes').send({ name: 'Tacos' });

    const { events } = await captureEvents(() => importState({ ...backup, changeId: 'restore-1' }));
    const types = events.map((e) => e.type);

    expect(types[0]).toBe('categories-reordered');
    expect(types.at(-1)).toBe('items-reordered');
    expect(events.at(-1).data).toHaveLength(4);
    expect(types.filter((t) => t === 'recipe-deleted')).toHaveLength(2);
    expect(events.filter((e) => e.type === 'recipe-created').map((e) => e.data.name)).toEqual(['Pancakes']);
    expect(events.find((e) => e.type === 'recipe-created').data.ingredients).toHaveLength(2);
    expect(types).toContain('recurring-deleted');
    expect(types).toContain('recurring-created');
    expect(events.every((e) => e.changeId === 'restore-1')).toBe(true);
  });

  it('can restore to an empty state', async () => {
    await seed();
    const empty = await exportState();
    for (const table of Object.keys(empty.tables)) empty.tables[table] = [];

    expect((await importState(empty)).status).toBe(200);
    expect((await request(app).get('/api/items')).body).toEqual([]);
    expect((await request(app).get('/api/categories')).body).toEqual([]);
  });

  it('takes a backup from before the tick log, and keeps the log', async () => {
    await seed();
    const backup = await exportState();
    const { tick_log: log, ...tables } = backup.tables;
    expect(log).toHaveLength(1);

    expect((await importState({ ...backup, tables })).status).toBe(200);
    expect((await exportState()).tables.tick_log).toEqual(log);
  });

  it('checks a backup without changing anything on a dry run', async () => {
    await seed();
    const backup = await exportState();
    await request(app).post('/api/items').send({ name: 'Cheese' });
    const before = await exportState();

    const { result: res, events } = await captureEvents(() => importState(backup, '?dry_run=true'));
    expect(res.body).toMatchObject({ restored: false, dryRun: true, counts: { items: 4 } });
    expect(events).toEqual([]);
    expect((await exportState()).tables).toEqual(before.tables);
  });

  it('accepts backups larger than the default body limit', async () => {
    const backup = await exportState();
    backup.tables.items = Array.from({ length: 2000 }, (_, i) => ({
      id: i + 1, name: `Item number ${i} with a fairly long name`, position_in_list: i, checked: 0,
    }));
    const res = await importState(backup);
    expect(res.status).toBe(200);
    expect((await request(app).get('/api/items')).body).toHaveLength(2000);
  });

  describe('rejects a bad backup and leaves everything as it was', () => {
    let before;

    beforeEach(async () => {
      await seed();
      before = await exportState();
    });

    afterEach(async () => {
      expect((await exportState()).tables).toEqual(before.tables);
    });

    it('rejects something that is not a backup', async () => {
      const res = await importState({ items: [] });
      expect(res.status).toBe(400);
      expect(res.body.error).toContain('Not a Groceries backup');
    });

    it('rejects another version', async () => {
      const res = await importState({ ...before, version: 2 });
      expect(res.status).toBe(400);
      expect(res.body.error).toContain('Unsupported backup version 2');
    });

    it('rejects a missing table', async () => {
      const { recipes, ...tables } = before.tables;
      void recipes;
      const res = await importState({ ...before, tables });
      expect(res.status).toBe(400);
      expect(res.body.error).toContain('"recipes" must be an array');
    });

    it('rejects an unknown column', async () => {
      const backup = structuredClone(before);
      backup.tables.items[0].colour = 'red';
      const res = await importState(backup);
      expect(res.status).toBe(400);
      expect(res.body.error).toContain('Unknown column "colour" in items row 1');
    });

    it('rejects a row that breaks a foreign key, after deleting nothing', async () => {
      const backup = structuredClone(before);
      backup.tables.items[0].category_id = 999;
      const res = await importState(backup);
      expect(res.status).toBe(400);
      expect(res.body.error).toContain('Could not restore items row 1');
    });

    it('rejects a row missing a required column', async () => {
      const backup = structuredClone(before);
      delete backup.tables.recipes[0].name;
      const res = await importState(backup);
      expect(res.status).toBe(400);
      expect(res.body.error).toContain('Could not restore recipes row 1');
    });
  });
});
