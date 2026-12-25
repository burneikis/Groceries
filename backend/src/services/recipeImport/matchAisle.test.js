import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { closeDatabase, getDatabase, initializeDatabase } from '../../db/database.js';
import { seedCategories } from '../../db/seed.js';
import { matchAisles, wordListAisle } from './matchAisle.js';

const idOf = (name) => getDatabase().prepare('SELECT id FROM categories WHERE name = ?').get(name).id;

beforeEach(() => {
  closeDatabase();
  initializeDatabase(':memory:');
  seedCategories();
});
afterEach(() => closeDatabase());

describe('matchAisles', () => {
  it('uses an exact learned name first', () => {
    const db = getDatabase();
    db.prepare('INSERT INTO item_category_mappings (item_name_lower, category_id) VALUES (?, ?)').run('coconut milk', idOf('Dairy & Eggs'));
    expect(matchAisles(db, ['Coconut milk'])).toEqual([{ category_id: idOf('Dairy & Eggs'), aisle_source: 'learned' }]);
  });

  it('matches plurals and names used on the list or in recipes', () => {
    const db = getDatabase();
    db.prepare("INSERT INTO items (name, category_id) VALUES ('Tomato', ?)").run(idOf('Other'));
    expect(matchAisles(db, ['tomatoes'])[0]).toEqual({ category_id: idOf('Other'), aisle_source: 'learned' });
  });

  it('finds a known name inside a longer one, longest first', () => {
    const db = getDatabase();
    const map = db.prepare('INSERT INTO item_category_mappings (item_name_lower, category_id) VALUES (?, ?)');
    map.run('chicken', idOf('Other'));
    map.run('chicken thighs', idOf('Frozen Foods'));
    expect(matchAisles(db, ['Boneless chicken thighs', 'Chicken breast']).map((m) => m.category_id))
      .toEqual([idOf('Frozen Foods'), idOf('Other')]);
  });

  it('falls back to the word list as a guess', () => {
    const db = getDatabase();
    expect(matchAisles(db, ['Red onion', 'Laksa paste', 'Feta', 'Mystery thing'])).toEqual([
      { category_id: idOf('Fruit & Vegetables'), aisle_source: 'guess' },
      { category_id: idOf('Pantry'), aisle_source: 'guess' },
      { category_id: idOf('Dairy & Eggs'), aisle_source: 'guess' },
      { category_id: null, aisle_source: null },
    ]);
  });

  it('never guesses into a renamed default aisle', () => {
    const db = getDatabase();
    db.prepare("UPDATE categories SET name = 'Veggies' WHERE name = 'Fruit & Vegetables'").run();
    expect(matchAisles(db, ['Red onion'])[0]).toEqual({ category_id: null, aisle_source: null });
  });

  it('ignores a learned aisle that no longer exists', () => {
    const db = getDatabase();
    db.pragma('foreign_keys = OFF');
    db.prepare('INSERT INTO item_category_mappings (item_name_lower, category_id) VALUES (?, ?)').run('feta', 999);
    db.pragma('foreign_keys = ON');
    expect(matchAisles(db, ['Feta'])[0]).toEqual({ category_id: idOf('Dairy & Eggs'), aisle_source: 'guess' });
  });
});

describe('wordListAisle', () => {
  it.each([
    ['Coconut milk', 'Pantry'],
    ['Milk', 'Dairy & Eggs'],
    ['Chicken stock', 'Pantry'],
    ['Chicken thighs', 'Meat & Seafood'],
    ['Ground cumin', 'Pantry'],
    ['Ground beef', 'Meat & Seafood'],
    ['Dried rice noodles', 'Pantry'],
    ['Frozen peas', 'Frozen Foods'],
    ['Spring onions', 'Fruit & Vegetables'],
    ['Diced tomatoes', 'Pantry'],
    ['Cherry tomatoes', 'Fruit & Vegetables'],
    ['Sourdough', 'Bakery'],
    ['White wine', 'Beverages'],
    ['Red pepper', 'Fruit & Vegetables'],
    ['Gizmo', null],
  ])('%s → %s', (name, aisle) => {
    expect(wordListAisle(name)).toBe(aisle);
  });
});
