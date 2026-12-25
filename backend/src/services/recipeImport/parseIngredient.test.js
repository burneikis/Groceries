import { describe, expect, it } from 'vitest';
import { isStaple, linesFromText, parseIngredient, prettyNumber } from './parseIngredient.js';

/** [line, name, amount, note] */
const CASES = [
  ['2 tbsp olive oil', 'Olive oil', '2 tbsp', ''],
  ['3 garlic cloves, finely chopped', 'Garlic', '3 cloves', 'finely chopped'],
  ['2 cloves garlic, minced', 'Garlic', '2 cloves', 'minced'],
  ['1 x 400g can chickpeas, drained and rinsed', 'Chickpeas', '1 × 400 g can', 'drained and rinsed'],
  ['2 x 400ml cans coconut milk', 'Coconut milk', '2 × 400 ml cans', ''],
  ['2 x 400g tins chopped tomatoes', 'Chopped tomatoes', '2 × 400 g tins', ''],
  ['1 (14 ounce) can diced tomatoes', 'Diced tomatoes', '1 × 14 oz can', ''],
  ['1 can (400g) black beans', 'Black beans', '1 × 400 g can', ''],
  ['14 oz. can tomatoes', 'Tomatoes', '14 oz can', ''],
  ['200g (7oz) feta, crumbled', 'Feta', '200 g', 'crumbled'],
  ['100 g / 3.5 oz parmesan, grated', 'Parmesan', '100 g', 'grated'],
  ['1 cup (250ml) milk', 'Milk', '1 cup', ''],
  ['8 oz (225g) cream cheese, softened', 'Cream cheese', '8 oz', 'softened'],
  ['1½ cups plain flour', 'Plain flour', '1½ cups', ''],
  ['1 1/2 teaspoons baking soda', 'Baking soda', '1½ tsp', ''],
  ['1/2 cup laksa paste', 'Laksa paste', '½ cup', ''],
  ['1/3 cup (80ml) soy sauce', 'Soy sauce', '⅓ cup', ''],
  ['1/4 tsp chilli flakes (optional)', 'Chilli flakes', '¼ tsp', 'optional'],
  ['0.5 tsp paprika', 'Paprika', '0.5 tsp', ''],
  ['2–3 spring onions, thinly sliced', 'Spring onions', '2–3', 'thinly sliced'],
  ['1-2 tsp sriracha', 'Sriracha', '1–2 tsp', ''],
  ['3-4 cups water', 'Water', '3–4 cups', ''],
  ['Juice of 1 lemon', 'Lemon', '1', 'juice'],
  ['Finely grated zest of 1 lemon', 'Lemon', '1', 'finely grated zest'],
  ['Handful of coriander leaves', 'Coriander', 'handful', 'leaves'],
  ['a pinch of salt', 'Salt', 'pinch', ''],
  ['A few sprigs of thyme', 'Thyme', 'few sprigs', ''],
  ['Salt and pepper, to taste', 'Salt and pepper', '', 'to taste'],
  ['Fresh basil, to serve', 'Fresh basil', '', 'to serve'],
  ['Olive oil, for frying', 'Olive oil', '', 'for frying'],
  ['2 large eggs', 'Eggs', '2 large', ''],
  ['1 small brown onion', 'Brown onion', '1 small', ''],
  ['1 heaped tbsp miso', 'Miso', '1 heaped tbsp', ''],
  ['500g boneless, skinless chicken thighs, cut into pieces', 'Boneless skinless chicken thighs', '500 g', 'cut into pieces'],
  ['1.5kg potatoes, peeled', 'Potatoes', '1.5 kg', 'peeled'],
  ['1 x 2.5kg whole chicken', 'Whole chicken', '1 × 2.5 kg', ''],
  ['300ml thickened cream', 'Thickened cream', '300 ml', ''],
  ['4 salmon fillets', 'Salmon', '4 fillets', ''],
  ['2 celery stalks, diced', 'Celery', '2 stalks', 'diced'],
  ['1 bunch kale', 'Kale', '1 bunch', ''],
  ['½ bunch coriander', 'Coriander', '½ bunch', ''],
  ['1 tablespoon soy sauce', 'Soy sauce', '1 tbsp', ''],
  ['3 tablespoons butter, melted', 'Butter', '3 tbsp', 'melted'],
  ['1 lb ground beef', 'Ground beef', '1 lb', ''],
  ['2 tbsp. olive oil', 'Olive oil', '2 tbsp', ''],
  ['1 onion, finely diced (about 1 cup)', 'Onion', '1', 'finely diced'],
  ['2 cups chicken stock (or vegetable stock)', 'Chicken stock', '2 cups', 'or vegetable stock'],
  ['10 cherry tomatoes, halved', 'Cherry tomatoes', '10', 'halved'],
  ['1 kg beef chuck, cut into 4cm cubes', 'Beef chuck', '1 kg', 'cut into 4cm cubes'],
  ['Chicken thighs 500g', 'Chicken thighs', '500 g', ''],
  ['▢ 2 tbsp fish sauce', 'Fish sauce', '2 tbsp', ''],
  ['1 &frac12; cups plain flour', 'Plain flour', '1½ cups', ''],
  ['1 cup basmati rice, rinsed', 'Basmati rice', '1 cup', 'rinsed'],
  ['3 eggs', 'Eggs', '3', ''],
  ['1 egg', 'Egg', '1', ''],
  ['Sea salt', 'Sea salt', '', ''],
  ['Pinch of sugar', 'Sugar', 'pinch', ''],
  ['200g feta – crumbled', 'Feta', '200 g', 'crumbled'],
];

describe('parseIngredient', () => {
  it.each(CASES)('reads %j', (line, name, amount, note) => {
    const parsed = parseIngredient(line);
    expect({ name: parsed.name, amount: parsed.amount, description: parsed.description })
      .toEqual({ name, amount, description: note });
    expect(parsed.header).toBe(false);
    expect(parsed.unsure).toBe(false);
  });

  it.each(['For the dressing:', 'SAUCE', 'For the topping'])('treats %j as a group header', (line) => {
    expect(parseIngredient(line).header).toBe(true);
  });

  it('keeps the original line', () => {
    expect(parseIngredient('1 &frac12; cups flour').raw).toBe('1 ½ cups flour');
  });

  it('marks a line it cannot place as unsure', () => {
    expect(parseIngredient('flour 2 3 cups').unsure).toBe(true);
    expect(parseIngredient('').unsure).toBe(true);
  });

  it('moves the end of a very long name into the note', () => {
    const parsed = parseIngredient(`1 cup ${'very '.repeat(20)}fresh peas`);
    expect(parsed.name.length).toBeLessThanOrEqual(80);
    expect(parsed.description).toContain('peas');
  });
});

describe('isStaple', () => {
  it.each(['Salt', 'salt and pepper', 'Olive oil', 'water', 'Freshly ground black pepper'])('knows %j', (name) => {
    expect(isStaple(name)).toBe(true);
  });
  it.each(['Sesame oil', 'Chicken', 'Coconut water'])('leaves %j on the recipe', (name) => {
    expect(isStaple(name)).toBe(false);
  });
});

describe('prettyNumber', () => {
  it('writes common fractions as single characters', () => {
    expect(prettyNumber('1 1/2')).toBe('1½');
    expect(prettyNumber('1/3')).toBe('⅓');
    expect(prettyNumber('5/7')).toBe('5/7');
    expect(prettyNumber('2')).toBe('2');
  });
});

describe('linesFromText', () => {
  it('takes one ingredient per line and stops at the method', () => {
    const text = `Ingredients
- 2 tbsp olive oil
• 1 onion, chopped

1 x 400g can tomatoes
Method
1. Heat the oil in a large pan over medium heat.`;
    expect(linesFromText(text)).toEqual(['2 tbsp olive oil', '1 onion, chopped', '1 x 400g can tomatoes']);
  });

  it('skips lines that read like steps, and very long lines', () => {
    const text = 'Preheat the oven to 180C and line a tray\n250g butter\n' + 'x'.repeat(130);
    expect(linesFromText(text)).toEqual(['250g butter']);
  });

  it('keeps at most 100 lines', () => {
    expect(linesFromText(Array.from({ length: 150 }, (_, i) => `${i} eggs`).join('\n'))).toHaveLength(100);
  });
});
