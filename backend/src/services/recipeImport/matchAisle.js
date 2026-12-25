import { normalizeName } from '../../utils/names.js';

/**
 * Guess an aisle for each imported ingredient.
 *
 * Imported names are wordier than typed ones ("red onion", "boneless
 * chicken thighs"), so an exact lookup alone would leave most rows on idk.
 * In order, stopping at the first hit:
 *   1. the exact name, as the add bar does today;
 *   2. the same name with plurals and case aside;
 *   3. a name you've used before inside this one, longest first
 *      ("red onion" takes onion's aisle);
 *   4. a built-in word list, pointing only at the default aisle names and
 *      only while an aisle of that exact name exists;
 *   5. none (idk).
 * Steps 1 to 3 come from your own history and are reported as `learned`;
 * step 4 as `guess`.
 */

const FRUIT_VEG = 'Fruit & Vegetables';
const MEAT = 'Meat & Seafood';
const DAIRY = 'Dairy & Eggs';
const PANTRY = 'Pantry';
const BAKERY = 'Bakery';
const FROZEN = 'Frozen Foods';
const DRINKS = 'Beverages';

/** Phrases checked before single words, longest first. */
const PHRASES = [
  ['coconut milk', PANTRY], ['coconut cream', PANTRY], ['cream cheese', DAIRY], ['sour cream', DAIRY],
  ['ice cream', FROZEN], ['fish sauce', PANTRY], ['soy sauce', PANTRY], ['oyster sauce', PANTRY],
  ['hoisin sauce', PANTRY], ['tomato paste', PANTRY], ['tomato sauce', PANTRY], ['tomato puree', PANTRY],
  ['peanut butter', PANTRY], ['curry paste', PANTRY], ['chilli flake', PANTRY], ['chili flake', PANTRY],
  ['red pepper flake', PANTRY], ['chilli sauce', PANTRY], ['chilli powder', PANTRY], ['chili powder', PANTRY],
  ['rice noodle', PANTRY], ['egg noodle', PANTRY], ['bread crumb', PANTRY], ['breadcrumb', PANTRY],
  ['spring onion', FRUIT_VEG], ['green onion', FRUIT_VEG], ['bean sprout', FRUIT_VEG], ['sweet potato', FRUIT_VEG],
  ['green bean', FRUIT_VEG], ['snow pea', FRUIT_VEG], ['sugar snap', FRUIT_VEG], ['bok choy', FRUIT_VEG],
  ['bell pepper', FRUIT_VEG], ['red pepper', FRUIT_VEG], ['green pepper', FRUIT_VEG], ['yellow pepper', FRUIT_VEG], ['baking powder', PANTRY], ['baking soda', PANTRY], ['bicarbonate of soda', PANTRY],
  ['maple syrup', PANTRY], ['olive oil', PANTRY], ['sesame oil', PANTRY], ['stock cube', PANTRY],
  ['puff pastry', FROZEN], ['shortcrust pastry', FROZEN], ['frozen', FROZEN], ['greek yogurt', DAIRY],
  ['creme fraiche', DAIRY], ['crème fraîche', DAIRY], ['white wine', DRINKS], ['red wine', DRINKS],
  ['lemon juice', FRUIT_VEG], ['lime juice', FRUIT_VEG], ['cooking wine', PANTRY], ['canned', PANTRY],
  ['tinned', PANTRY], ['diced tomato', PANTRY], ['crushed tomato', PANTRY], ['chopped tomato', PANTRY],
];

/** Single words, matched from the end of the name (the noun usually comes last). */
const WORDS = new Map(Object.entries({
  [FRUIT_VEG]: 'onion garlic ginger carrot potato tomato lettuce spinach kale capsicum cucumber zucchini courgette eggplant aubergine mushroom broccoli broccolini cauliflower cabbage celery leek scallion shallot chilli chili jalapeno lemon lime orange apple banana avocado coriander cilantro parsley basil mint thyme rosemary dill chive sage oregano herb lemongrass pumpkin squash corn asparagus rocket arugula berry strawberry blueberry raspberry grape mango pineapple pear peach plum beetroot beet radish fennel choy salad lettuce cherry kiwi melon watermelon nectarine apricot fig date pomegranate turnip parsnip okra pea edamame silverbeet chard watercress endive witlof',
  [MEAT]: 'chicken beef pork lamb mince bacon sausage ham prosciutto pancetta chorizo salami turkey duck steak salmon tuna fish prawn shrimp scallop mussel squid calamari crab cod barramundi snapper trout veal venison rib brisket chuck thigh drumstick wing breast fillet anchovy oyster clam lobster',
  [DAIRY]: 'milk cream butter cheese cheddar parmesan parmigiano mozzarella feta ricotta halloumi yogurt yoghurt egg mascarpone gruyere brie camembert gouda pecorino burrata paneer buttermilk ghee',
  [BAKERY]: 'bread baguette roll bun tortilla wrap pita naan sourdough croissant brioche bagel muffin ciabatta focaccia loaf',
  [PANTRY]: 'flour sugar rice pasta noodle spaghetti penne fettuccine linguine lasagne macaroni oil vinegar sauce stock broth paste spice cumin paprika cinnamon turmeric nutmeg cardamom clove allspice salt pepper honey syrup chickpea lentil bean oat almond cashew peanut walnut pecan pistachio hazelnut sesame seed yeast vanilla cocoa chocolate mustard mayonnaise mayo ketchup curry cornflour cornstarch quinoa couscous tahini miso sriracha gochujang harissa caper olive raisin sultana bouillon gelatine polenta semolina vermicelli ramen udon soba panko passata molasses treacle jam marmalade coffee tea',
  [DRINKS]: 'wine beer cider juice soda tonic',
}).flatMap(([aisle, words]) => words.split(' ').map((word) => [word, aisle])));

/** Words that point to dried pantry goods whatever comes after them. */
const PANTRY_PREFIX = /^(dried|ground|dry)\s+(?!beef|pork|chicken|lamb|turkey|veal)/;

/**
 * The aisle a name points to in the word list, as a default aisle name.
 * @param {string} name
 * @returns {string|null}
 */
export function wordListAisle(name) {
  const key = normalizeName(name).replace(/[^a-z0-9èéêàâçîïôûüœ&\s-]/g, ' ').replace(/\s+/g, ' ').trim();
  if (!key) return null;
  if (PANTRY_PREFIX.test(key)) return PANTRY;
  for (const [phrase, aisle] of PHRASES) {
    if (new RegExp(`(^|\\s)${normalizeName(phrase)}(\\s|$)`).test(key)) return aisle;
  }
  const words = key.split(' ');
  for (let i = words.length - 1; i >= 0; i--) {
    const hit = WORDS.get(words[i]) ?? WORDS.get(words[i].replace(/s$/, ''));
    if (hit) return hit;
  }
  return null;
}

/** Every name the household has given an aisle, with that aisle. */
function knownNames(db) {
  const rows = db.prepare(`
    SELECT item_name_lower AS name, category_id, use_count + 1000 AS weight FROM item_category_mappings
    UNION ALL SELECT name, category_id, 2 FROM items WHERE category_id IS NOT NULL
    UNION ALL SELECT name, category_id, 1 FROM recipe_ingredients WHERE category_id IS NOT NULL
    UNION ALL SELECT name, category_id, 1 FROM recurring_items WHERE category_id IS NOT NULL
  `).all();
  const valid = new Set(db.prepare('SELECT id FROM categories').all().map((c) => c.id));

  /** normalised name → {categoryId, weight} keeping the strongest source */
  const byKey = new Map();
  for (const row of rows) {
    if (!valid.has(row.category_id)) continue;
    const key = normalizeName(row.name);
    if (!key) continue;
    const current = byKey.get(key);
    if (!current || row.weight > current.weight) byKey.set(key, { categoryId: row.category_id, weight: row.weight });
  }
  return byKey;
}

/**
 * @param {import('better-sqlite3').Database} db
 * @param {string[]} names
 * @returns {{category_id: number|null, aisle_source: 'learned'|'guess'|null}[]}
 */
export function matchAisles(db, names) {
  const exact = db.prepare('SELECT category_id FROM item_category_mappings WHERE item_name_lower = ?');
  const known = knownNames(db);
  const knownKeys = [...known.keys()].sort((a, b) => b.length - a.length);
  const categoryIdByName = new Map(db.prepare('SELECT id, name FROM categories').all().map((c) => [c.name, c.id]));
  const validIds = new Set(categoryIdByName.values());

  return names.map((name) => {
    const lower = String(name ?? '').toLowerCase().trim();
    if (!lower) return { category_id: null, aisle_source: null };

    const direct = exact.get(lower);
    if (direct && validIds.has(direct.category_id)) return { category_id: direct.category_id, aisle_source: 'learned' };

    const key = normalizeName(lower);
    if (known.has(key)) return { category_id: known.get(key).categoryId, aisle_source: 'learned' };

    const inside = knownKeys.find((k) => new RegExp(`(^|\\s)${k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(\\s|$)`).test(key));
    if (inside) return { category_id: known.get(inside).categoryId, aisle_source: 'learned' };

    const aisleName = wordListAisle(lower);
    const id = aisleName ? categoryIdByName.get(aisleName) : undefined;
    if (id) return { category_id: id, aisle_source: 'guess' };

    return { category_id: null, aisle_source: null };
  });
}
