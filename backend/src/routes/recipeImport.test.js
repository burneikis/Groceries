import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  captureEvents, createTestApp, destroyTestApp, getDatabase, silenceConsole,
} from '../test/helpers.js';

const fixture = (name) => readFileSync(join(import.meta.dirname, '../test/fixtures/recipes', name), 'utf8');
const idOf = (name) => getDatabase().prepare('SELECT id FROM categories WHERE name = ?').get(name).id;

let app;
let pages;

beforeEach(() => {
  silenceConsole();
  app = createTestApp();
  // No real network in tests: pages come from fixtures, and the address
  // check is switched off because nothing is resolved.
  vi.stubEnv('RECIPE_IMPORT_ALLOW_PRIVATE', 'true');
  pages = {};
  vi.stubGlobal('fetch', vi.fn(async (url) => {
    if (!(url in pages)) throw new TypeError('fetch failed');
    const page = pages[url];
    return typeof page === 'string'
      ? new Response(page, { headers: { 'content-type': 'text/html' } })
      : page;
  }));
});

afterEach(() => {
  destroyTestApp();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

const preview = (body) => request(app).post('/api/recipes/import/preview').send(body);
const countRecipes = () => getDatabase().prepare('SELECT COUNT(*) AS n FROM recipes').get().n;

describe('POST /api/recipes/import/preview', () => {
  it('drafts a recipe from a link and writes nothing', async () => {
    pages['https://example.com/laksa?utm_source=x'] = fixture('yoast-graph.html');
    const { result: res, events } = await captureEvents(() => preview({ url: 'https://example.com/laksa?utm_source=x' }));

    expect(res.status).toBe(200);
    expect(res.body.draft).toMatchObject({
      name: 'Chicken Laksa',
      source_url: 'https://example.com/laksa',
      servings: 4,
    });
    expect(res.body.draft.ingredients.map((i) => i.name)).toEqual([
      'Laksa paste', 'Boneless skinless chicken thighs', 'Coconut milk', 'Chicken stock',
      'Dried rice noodles', 'Bean sprouts', 'Fresh coriander', 'Lime',
    ]);
    expect(res.body.draft.left_out.map((i) => i.name)).toEqual(['Vegetable oil', 'Salt & pepper']);
    expect(res.body.draft.ingredients[1]).toMatchObject({
      amount: '500 g', description: 'cut into bite-size pieces', category_id: idOf('Meat & Seafood'), aisle_source: 'guess',
    });
    expect(res.body.duplicate).toBeNull();
    expect(countRecipes()).toBe(0);
    expect(events).toEqual([]);
  });

  it('drafts a recipe from pasted text', async () => {
    const res = await preview({ text: '2 eggs\n1 cup milk\n1 cup milk\nSalt', name: 'Batter' });
    expect(res.status).toBe(200);
    expect(res.body.draft.name).toBe('Batter');
    expect(res.body.draft.ingredients).toEqual([
      expect.objectContaining({ name: 'Eggs', amount: '2' }),
      expect.objectContaining({ name: 'Milk', amount: '1 cup' }),
    ]);
    expect(res.body.draft.left_out).toEqual([expect.objectContaining({ name: 'Salt' })]);
  });

  it('joins the same ingredient listed twice', async () => {
    const res = await preview({ text: '50 g butter, for the base\n2 tbsp butter, melted' });
    expect(res.body.draft.ingredients).toEqual([
      expect.objectContaining({ name: 'Butter', amount: '50 g + 2 tbsp', description: 'for the base; melted' }),
    ]);
  });

  it('uses the aisle you have used before', async () => {
    getDatabase().prepare('INSERT INTO item_category_mappings (item_name_lower, category_id) VALUES (?, ?)')
      .run('lime', idOf('Other'));
    const res = await preview({ text: '1 lime' });
    expect(res.body.draft.ingredients[0]).toMatchObject({ category_id: idOf('Other'), aisle_source: 'learned' });
  });

  it('lists the recipes on a page with several, and imports the one picked', async () => {
    pages['https://example.com/dips'] = fixture('two-recipes.html');
    const first = await preview({ url: 'https://example.com/dips' });
    expect(first.body.choices).toEqual([{ index: 0, name: 'Hummus' }, { index: 1, name: 'Tzatziki' }]);
    const second = await preview({ url: 'https://example.com/dips', choice: 1 });
    expect(second.body.draft.name).toBe('Tzatziki');
  });

  it('points out a link imported before', async () => {
    getDatabase().prepare("INSERT INTO recipes (name, source_url) VALUES ('My laksa', 'https://example.com/laksa')").run();
    pages['http://www.example.com/laksa/#comments'] = fixture('yoast-graph.html');
    const res = await preview({ url: 'http://www.example.com/laksa/#comments' });
    expect(res.body.duplicate).toMatchObject({ name: 'My laksa' });
  });

  it('points out a recipe with the same name', async () => {
    getDatabase().prepare("INSERT INTO recipes (name) VALUES ('chicken laksa')").run();
    pages['https://example.com/other'] = fixture('yoast-graph.html');
    const res = await preview({ url: 'https://example.com/other' });
    expect(res.body.duplicate).toBeNull();
    expect(res.body.same_name).toMatchObject({ name: 'chicken laksa' });
  });

  it.each([
    [{ url: 'ftp://example.com' }, 'bad_url'],
    [{ url: 'https://example.com/none' }, 'no_recipe'],
    [{ url: 'https://example.com/check' }, 'blocked'],
    [{ url: 'https://example.com/forbidden' }, 'blocked'],
    [{ url: 'https://example.com/missing' }, 'fetch_failed'],
    [{ text: '\n\n' , url: '' }, null],
  ])('explains a failure: %j', async (body, code) => {
    pages['https://example.com/none'] = fixture('no-recipe.html');
    pages['https://example.com/check'] = fixture('bot-check.html');
    pages['https://example.com/forbidden'] = new Response('no', { status: 403, headers: { 'content-type': 'text/html' } });
    const res = await preview(body);
    if (code) {
      expect(res.status).toBe(422);
      expect(res.body).toMatchObject({ code, error: expect.any(String) });
    } else {
      expect(res.status).toBe(400);
    }
  });

  it('gives the page title when no recipe is found, for naming the pasted one', async () => {
    pages['https://example.com/none'] = fixture('no-recipe.html');
    const res = await preview({ url: 'https://example.com/none' });
    expect(res.body.title).toBe('About us');
  });

  it('refuses a private address when the switch is off', async () => {
    vi.stubEnv('RECIPE_IMPORT_ALLOW_PRIVATE', 'false');
    const res = await preview({ url: 'http://192.168.1.1/' });
    expect(res.status).toBe(422);
    expect(res.body.code).toBe('private_address');
    expect(fetch).not.toHaveBeenCalled();
  });
});

describe('saving an imported recipe', () => {
  it('keeps the link, servings and notes', async () => {
    const res = await request(app).post('/api/recipes').send({
      name: 'Laksa',
      source_url: 'https://example.com/laksa',
      servings: 4,
      ingredients: [{ name: 'Garlic', amount: '3 cloves', description: 'finely chopped' }],
    });
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ source_url: 'https://example.com/laksa', servings: 4 });
    expect(res.body.ingredients[0]).toMatchObject({ amount: '3 cloves', description: 'finely chopped' });
  });

  it('refuses a link that is not a web link, and odd servings', async () => {
    expect((await request(app).post('/api/recipes').send({ name: 'X', source_url: 'javascript:alert(1)' })).status).toBe(400);
    expect((await request(app).post('/api/recipes').send({ name: 'X', servings: 0 })).status).toBe(400);
    expect((await request(app).post('/api/recipes').send({ name: 'X', servings: 2.5 })).status).toBe(400);
  });

  it('only changes the link and servings on an edit when they are sent', async () => {
    const created = await request(app).post('/api/recipes').send({ name: 'Laksa', source_url: 'https://example.com/l', servings: 4 });
    const kept = await request(app).put(`/api/recipes/${created.body.id}`).send({ name: 'Laksa!' });
    expect(kept.body).toMatchObject({ source_url: 'https://example.com/l', servings: 4 });
    const changed = await request(app).put(`/api/recipes/${created.body.id}`).send({ name: 'Laksa!', servings: 6, source_url: null });
    expect(changed.body).toMatchObject({ source_url: null, servings: 6 });
  });

  it('learns the aisle picked for an ingredient', async () => {
    await request(app).post('/api/recipes').send({
      name: 'Laksa', ingredients: [{ name: 'Laksa paste', category_id: idOf('Other') }],
    });
    const res = await request(app).get('/api/items/suggest-category').query({ name: 'laksa paste' });
    expect(res.body.category_id).toBe(idOf('Other'));
  });
});

describe('/api/recipe-imports (the share-sheet inbox)', () => {
  it('stores a recipe sent with the page JSON-LD, without fetching', async () => {
    const ld = fixture('yoast-graph.html').match(/<script[^>]*>([\s\S]*?)<\/script>/)[1];
    const { result: res, events } = await captureEvents(() => request(app).post('/api/recipe-imports')
      .send({ url: 'https://example.com/laksa', title: 'Chicken Laksa | Example', ld_json: [ld] }));

    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ id: expect.any(Number), name: 'Chicken Laksa', message: 'Chicken Laksa is waiting on the Recipes tab.' });
    expect(res.body.draft.ingredients.length).toBeGreaterThan(5);
    expect(fetch).not.toHaveBeenCalled();
    expect(events.map((e) => e.type)).toEqual(['recipe-import-added']);

    const list = await request(app).get('/api/recipe-imports');
    expect(list.body).toEqual([expect.objectContaining({ id: res.body.id, name: 'Chicken Laksa', draft: expect.any(Object) })]);
  });

  it('accepts the JSON sent as plain text', async () => {
    const res = await request(app).post('/api/recipe-imports')
      .set('Content-Type', 'text/plain')
      .send(JSON.stringify({ text: '2 eggs', title: 'Eggs' }));
    expect(res.status).toBe(201);
    expect(res.body.name).toBe('Eggs');
  });

  it('fetches the page itself when the Shortcut sends only a link', async () => {
    pages['https://example.com/pancakes'] = fixture('wprm-plain.html');
    const res = await request(app).post('/api/recipe-imports').send({ url: 'https://example.com/pancakes' });
    expect(res.status).toBe(201);
    expect(res.body.name).toBe('Easy Pancakes & Syrup');
  });

  it('tells the Shortcut when nothing could be read', async () => {
    pages['https://example.com/none'] = fixture('no-recipe.html');
    const res = await request(app).post('/api/recipe-imports').send({ url: 'https://example.com/none', ld_json: '{"@type":"Thing"}' });
    expect(res.status).toBe(422);
    expect(res.body.message).toMatch(/No recipe/);
    expect((await request(app).get('/api/recipe-imports')).body).toEqual([]);
  });

  it('removes a reviewed import and says so', async () => {
    const created = await request(app).post('/api/recipe-imports').send({ text: '2 eggs', title: 'Eggs' });
    const { result: res, events } = await captureEvents(() => request(app).delete(`/api/recipe-imports/${created.body.id}`));
    expect(res.status).toBe(204);
    expect(events).toEqual([expect.objectContaining({ type: 'recipe-import-removed', data: { id: created.body.id } })]);
    expect((await request(app).delete(`/api/recipe-imports/${created.body.id}`)).status).toBe(404);
  });
});
