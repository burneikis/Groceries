import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { extractRecipes, pageTitle, parseYield } from './extractRecipe.js';

const fixture = (name) => readFileSync(join(import.meta.dirname, '../../test/fixtures/recipes', name), 'utf8');

describe('extractRecipes', () => {
  it('finds a recipe inside a Yoast-style @graph', () => {
    const [recipe] = extractRecipes(fixture('yoast-graph.html'));
    expect(recipe.name).toBe('Chicken Laksa');
    expect(recipe.servings).toBe(4);
    expect(recipe.yieldText).toBe('4 servings');
    expect(recipe.ingredients).toHaveLength(10);
    expect(recipe.ingredients.at(-1)).toBe('Salt & pepper, to taste');
  });

  it('reads an @type list, entities and a trailing comma', () => {
    const [recipe] = extractRecipes(fixture('wprm-plain.html'));
    expect(recipe.name).toBe('Easy Pancakes & Syrup');
    expect(recipe.servings).toBe(12);
    expect(recipe.yieldText).toBe('Makes 12 pancakes');
    expect(recipe.ingredients[0]).toBe('▢ 1 ½ cups plain flour');
    expect(recipe.ingredients[3]).toBe('▢ 1 ½ cups (375ml) milk');
  });

  it('falls back to microdata', () => {
    const [recipe] = extractRecipes(fixture('microdata.html'));
    expect(recipe.name).toBe("Granny's Pea Soup");
    expect(recipe.servings).toBe(6);
    expect(recipe.ingredients).toEqual(['1 onion , chopped', '2 carrots', '500g split peas', '1 ham hock']);
  });

  it('returns every recipe on a page with several', () => {
    expect(extractRecipes(fixture('two-recipes.html')).map((r) => r.name)).toEqual(['Hummus', 'Tzatziki']);
  });

  it('returns nothing for a page without a recipe', () => {
    expect(extractRecipes(fixture('no-recipe.html'))).toEqual([]);
    expect(extractRecipes('not html at all')).toEqual([]);
  });

  it('ignores broken JSON-LD', () => {
    expect(extractRecipes('<script type="application/ld+json">{nope</script>')).toEqual([]);
  });
});

describe('parseYield', () => {
  it.each([
    [4, 4, null],
    ['4', 4, '4'],
    ['Serves 4-6', 4, 'Serves 4-6'],
    [['6', '6 servings'], 6, '6 servings'],
    ['a crowd', null, 'a crowd'],
    [null, null, null],
  ])('reads %j', (value, servings, yieldText) => {
    const result = parseYield(value);
    expect(result.servings).toBe(servings);
    if (yieldText !== null) expect(result.yieldText).toBe(yieldText);
  });
});

describe('pageTitle', () => {
  it('prefers og:title', () => {
    expect(pageTitle(fixture('yoast-graph.html'))).toBe('Chicken Laksa');
  });
  it('drops the site name from <title>', () => {
    expect(pageTitle(fixture('no-recipe.html'))).toBe('About us');
  });
});
