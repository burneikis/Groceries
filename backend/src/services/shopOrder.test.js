import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createTestApp, destroyTestApp, getDatabase, silenceConsole } from '../test/helpers.js';
import { changeTime, findTrips, mergeTrip, shopRank } from './shopOrder.js';

const MINUTE = 60_000;
const PRODUCE = 1;

/** Ticks `gap` apart, starting at `start`. */
const ticks = (names, { start = 0, gap = 2 * MINUTE } = {}) =>
  names.map((name, i) => ({ action: 'tick', item_id: `${start}-${name}`, name, category_id: PRODUCE, at: start + i * gap }));
const tripNames = (log) => findTrips(log).map((trip) => trip.map((t) => t.name));

describe('findTrips', () => {
  const shop = ['a', 'b', 'c', 'd', 'e'];

  it('finds a shop', () => {
    expect(tripNames(ticks(shop))).toEqual([shop]);
  });

  it('ignores everything being ticked off in a burst at home', () => {
    expect(tripNames(ticks([...'abcdefghijklmnopqrst'], { gap: 1000 }))).toEqual([]);
  });

  it('ignores a burst with one early tick before it', () => {
    const burst = ticks(shop, { start: 20 * MINUTE, gap: 1000 });
    expect(tripNames([...ticks(['early']), ...burst])).toEqual([]);
  });

  it('splits trips at a long pause and where ticked items were cleared', () => {
    const second = ticks(shop, { start: 60 * MINUTE });
    expect(tripNames([...ticks(shop), ...second])).toEqual([shop, shop]);

    const soon = ticks(shop, { start: 15 * MINUTE });
    const clear = { action: 'clear', at: 14 * MINUTE };
    expect(tripNames([...ticks(shop), clear, ...soon])).toEqual([shop, shop]);
  });

  it('uses the last tick of an item, and drops one left unticked', () => {
    const log = ticks([...'abcdefg']);
    const again = (row, action, at) => ({ ...row, action, at });
    log.push(again(log[0], 'untick', 15 * MINUTE), again(log[0], 'tick', 16 * MINUTE));
    log.push(again(log[1], 'untick', 17 * MINUTE));
    expect(tripNames(log)).toEqual([['c', 'd', 'e', 'f', 'g', 'a']]);
  });
});

describe('mergeTrip', () => {
  it('starts from the first trip', () => {
    expect(mergeTrip([], ['a', 'b', 'c'])).toEqual(['a', 'b', 'c']);
  });

  it('lets the newer trip win, leaving items it did not include in place', () => {
    expect(mergeTrip(['a', 'x', 'b', 'y', 'c'], ['c', 'a', 'b'])).toEqual(['c', 'x', 'a', 'y', 'b']);
  });

  it('puts new items after the one picked up before them', () => {
    expect(mergeTrip(['a', 'b'], ['n1', 'a', 'n2', 'n3', 'b'])).toEqual(['n1', 'a', 'n2', 'n3', 'b']);
  });
});

describe('shopRank', () => {
  const order = ['carrot', 'cos lettuce', 'potato white', 'onion', 'brown onion'];

  it('matches names whatever their case, plural or punctuation', () => {
    expect(shopRank(order, 'Carrots')).toBe(0);
    expect(shopRank(order, 'Potato (White)')).toBe(2);
  });

  it('puts an unknown name just after the most similar known one', () => {
    expect(shopRank(order, 'baby cos lettuce')).toBe(1.5);
    expect(shopRank(order, 'lettuce')).toBe(1.5);
    expect(shopRank(order, 'large brown onions')).toBe(4.5);
  });

  it('only matches whole words, and sorts the rest last', () => {
    expect(shopRank(['corn'], 'peppercorn')).toBe(Infinity);
    expect(shopRank(order, 'dragonfruit')).toBe(Infinity);
  });
});

describe('changeTime', () => {
  it('believes the phone about the past but not the future', () => {
    expect(changeTime(500, 1000)).toBe(500);
    expect(changeTime(5000, 1000)).toBe(1000);
    for (const bad of [undefined, null, 'x', NaN, -1]) expect(changeTime(bad, 1000)).toBe(1000);
  });
});

describe('adding items in shop order', () => {
  let app;
  const add = async (name, category_id = PRODUCE) =>
    (await request(app).post('/api/items').send({ name, category_id })).body;
  const listed = async () =>
    (await request(app).get('/api/items')).body.filter((i) => !i.checked).map((i) => i.name);

  beforeEach(async () => {
    silenceConsole();
    app = createTestApp();
    // A past shop, sent late by a phone that was offline, then cleared.
    const start = Date.now() - 120 * MINUTE;
    const route = ['Lettuce', 'Tomatoes', 'Onion', 'Potatoes', 'Garlic', 'Ginger'];
    for (const [i, name] of route.entries()) {
      const { id } = await add(name);
      await request(app).patch(`/api/items/${id}/check`).send({ checked: true, at: start + i * 2 * MINUTE });
    }
    await request(app).delete('/api/items/checked').send({ at: start + 20 * MINUTE });
  });

  afterEach(() => {
    destroyTestApp();
    vi.restoreAllMocks();
  });

  it('slots typed items in, with unknown ones last', async () => {
    for (const name of ['Dragonfruit', 'Garlic', 'Lettuce', 'Red onion', 'Tomato']) await add(name);
    expect(await listed()).toEqual(['Lettuce', 'Tomato', 'Red onion', 'Garlic', 'Dragonfruit']);
  });

  it('slots a recipe in around what is already there', async () => {
    await add('Tomatoes');
    await add('Ginger');
    const { body: recipe } = await request(app).post('/api/recipes').send({
      name: 'Soup',
      ingredients: ['garlic', 'potatoes', 'lettuce'].map((name) => ({ name, category_id: PRODUCE })),
    });
    await request(app).post(`/api/recipes/${recipe.id}/add-to-list`).send({});
    expect(await listed()).toEqual(['lettuce', 'Tomatoes', 'potatoes', 'garlic', 'Ginger']);
  });

  it('slots wizard dinners and recurring items in together', async () => {
    const { body: recipe } = await request(app).post('/api/recipes').send({
      name: 'Soup',
      ingredients: [{ name: 'Ginger', category_id: PRODUCE }, { name: 'Onion', category_id: PRODUCE }],
    });
    const { body: recurring } = await request(app).post('/api/recurring').send({ name: 'Tomatoes', category_id: PRODUCE });
    await request(app).post('/api/mealplan/confirm').send({ recipeIds: [recipe.id], recurringItemIds: [recurring.id] });
    expect(await listed()).toEqual(['Tomatoes', 'Onion', 'Ginger']);
  });

  it('does not move items that were dragged', async () => {
    const garlic = await add('Garlic');
    const lettuce = await add('Lettuce');
    await request(app).put('/api/items/reorder').send({
      items: [{ id: garlic.id, position_in_list: 1 }, { id: lettuce.id, position_in_list: 2 }],
    });
    await add('Ginger');
    expect(await listed()).toEqual(['Garlic', 'Lettuce', 'Ginger']);
  });

  it('still groups duplicates', async () => {
    for (const name of ['Garlic', 'Onion', 'Ginger', 'garlic']) await add(name);
    expect(await listed()).toEqual(['Onion', 'Garlic', 'garlic', 'Ginger']);
  });

  it('logs a tick once when it changes nothing the second time', async () => {
    const { id } = await add('Lettuce');
    const count = () => getDatabase().prepare("SELECT COUNT(*) c FROM tick_log WHERE item_id = ?").get(id).c;
    await request(app).patch(`/api/items/${id}/check`).send({ checked: true });
    await request(app).patch(`/api/items/${id}/check`).send({ checked: true });
    expect(count()).toBe(1);
  });
});
