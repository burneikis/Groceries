import { test, expect, categoryGroup, nav } from '../support/fixtures.js';

/** Dinner suggestion titles in the order shown. */
const suggestionTitles = (page) =>
  page.getByRole('heading', { level: 3 }).allTextContents();

const countButton = (page, n) => page.getByRole('button', { name: String(n), exact: true });

async function seedRegulars(api, names) {
  for (const name of names) {
    await api.addRecipe({ name, regular: true, ingredients: [{ name: `${name} ingredient` }] });
  }
}

test.describe("What's for dinner? wizard", () => {
  test('opens from the Recipes screen and closes back to it', async ({ page }) => {
    await page.goto('/recipes');
    await page.getByRole('link', { name: "What's for dinner?" }).click();

    await expect(page).toHaveURL(/\/dinner$/);
    await expect(page.getByRole('heading', { name: "What's for dinner?" })).toBeVisible();
    await expect(countButton(page, 4)).toHaveAttribute('aria-pressed', 'true');

    await page.getByRole('button', { name: 'Cancel' }).click();
    await expect(page).toHaveURL(/\/recipes$/);
  });

  test('plans dinners, picks recurring items and adds it all to the list', async ({ page, api }) => {
    await api.addRecipe({
      name: 'Pasta',
      regular: true,
      ingredients: [
        { name: 'Spaghetti', category: 'Pantry' },
        { name: 'Tomatoes', amount: '400g', category: 'Fruit & Vegetables' },
      ],
    });
    await api.addRecipe({
      name: 'Stir fry',
      regular: true,
      ingredients: [
        { name: 'Rice', category: 'Pantry' },
        { name: 'Tomato', amount: '2', category: 'Fruit & Vegetables' },
      ],
    });
    await api.addRecipe({
      name: 'Salad',
      regular: true,
      ingredients: [{ name: 'Lettuce', category: 'Fruit & Vegetables' }],
    });
    await api.addRecipe({ name: 'Not a regular', ingredients: [{ name: 'Caviar' }] });
    await api.addRecurring({ name: 'Milk', amount: '2L', category: 'Dairy & Eggs' });
    await api.addRecurring({ name: 'Bread', category: 'Bakery' });
    await api.addItem({ name: 'Lettuce', category: 'Fruit & Vegetables' });
    await api.addItem({ name: 'Bread', category: 'Bakery' });

    // Start from the list, as a person would, so the wizard knows what is on it.
    await page.goto('/');
    await nav(page, 'Recipes').click();
    await page.getByRole('link', { name: "What's for dinner?" }).click();

    // Step 1: how many dinners.
    await countButton(page, 3).click();
    await expect(countButton(page, 3)).toHaveAttribute('aria-pressed', 'true');
    await page.getByRole('button', { name: 'Suggest dinners' }).click();

    // Step 2: suggestions come only from regular recipes.
    await expect.poll(async () => (await suggestionTitles(page)).sort()).toEqual([
      'Pasta',
      'Salad',
      'Stir fry',
    ]);
    await expect(page.getByText(/2 ingredients · Never cooked/).first()).toBeVisible();
    await page.getByRole('button', { name: 'Next' }).click();

    // Step 3: recurring items, unticked, with a note for ones already listed.
    const milk = page.getByRole('checkbox', { name: /Milk \(2L\)/ });
    const bread = page.getByRole('checkbox', { name: /Bread/ });
    await expect(milk).not.toBeChecked();
    await expect(bread).not.toBeChecked();
    await expect(bread).toHaveAccessibleName(/already on the list/);
    await milk.check();
    await page.getByRole('button', { name: 'Review ingredients' }).click();

    // Step 4: review. Same-named ingredients merge into one line.
    await expect(page.getByRole('button', { name: 'Add 5 to the list' })).toBeVisible();
    const tomatoes = page.getByRole('checkbox', { name: /Tomatoes \(400g \+ 2\)/ });
    await expect(tomatoes).toHaveAccessibleName(/Pasta, Stir fry/);
    await expect(page.getByRole('checkbox', { name: /Milk \(2L\)/ })).toHaveAccessibleName(/Recurring/);
    const lettuce = page.getByRole('checkbox', { name: /Lettuce/ });
    await expect(lettuce).toHaveAccessibleName(/already on the list/);

    await lettuce.uncheck();
    await expect(page.getByRole('button', { name: 'Add 4 to the list' })).toBeVisible();
    await page.getByRole('button', { name: /^Add \d+ to the list$/ }).click();

    // Done.
    await expect(page.getByText(/\d+ items added to your list\./)).toBeVisible();
    await page.getByRole('link', { name: 'Go to the list' }).click();
    await expect(page).toHaveURL(/\/$/);

    const pantry = categoryGroup(page, 'Pantry');
    await expect(pantry.getByRole('button', { name: 'Check Spaghetti' })).toBeVisible();
    await expect(pantry.getByRole('button', { name: 'Check Rice' })).toBeVisible();
    await expect(pantry.getByText('for Pasta')).toBeVisible();
    const dairy = categoryGroup(page, 'Dairy & Eggs');
    await expect(dairy.getByRole('button', { name: 'Check Milk' })).toBeVisible();
    await expect(dairy.getByText('recurring')).toBeVisible();

    // Lettuce was left out, so it is still on the list only once; Bread wasn't ticked.
    await expect(page.getByRole('button', { name: 'Check Lettuce' })).toHaveCount(1);
    await expect(page.getByRole('button', { name: 'Check Bread' })).toHaveCount(1);
    const names = (await api.items()).map((i) => i.name);
    expect(names).not.toContain('Caviar');
    expect(names.filter((n) => n === 'Lettuce')).toHaveLength(1);

    // The planned dinners now show as cooked today in the recipe data.
    const planned = (await api.recipes()).filter((r) => r.last_planned_at);
    expect(planned.map((r) => r.name).sort()).toEqual(['Pasta', 'Salad', 'Stir fry']);
  });

  test('swaps, removes, adds and reshuffles suggestions', async ({ page, api }) => {
    await seedRegulars(api, ['Chilli', 'Risotto', 'Lasagne', 'Burgers', 'Curry']);
    await page.goto('/dinner');
    await countButton(page, 3).click();
    await page.getByRole('button', { name: 'Suggest dinners' }).click();
    await expect.poll(async () => (await suggestionTitles(page)).length).toBe(3);

    // Swap the first dinner for one that wasn't shown.
    const before = await suggestionTitles(page);
    await page.getByRole('button', { name: 'Swap' }).first().click();
    await expect.poll(() => suggestionTitles(page)).not.toContain(before[0]);
    const afterSwap = await suggestionTitles(page);
    expect(afterSwap).toHaveLength(3);
    expect(new Set(afterSwap).size).toBe(3);

    // Remove one.
    await page.getByRole('button', { name: 'Remove' }).first().click();
    await expect.poll(async () => (await suggestionTitles(page)).length).toBe(2);

    // Add more until every regular is used, then Add another is disabled.
    const addAnother = page.getByRole('button', { name: 'Add another' });
    await addAnother.click();
    await addAnother.click();
    await addAnother.click();
    await expect.poll(async () => (await suggestionTitles(page)).length).toBe(5);
    await expect(addAnother).toBeDisabled();

    // Reshuffle starts over with the chosen count.
    await page.getByRole('button', { name: 'Reshuffle all' }).click();
    await expect.poll(async () => (await suggestionTitles(page)).length).toBe(3);
  });

  test('skips the recurring step when there are no recurring items', async ({ page, api }) => {
    await seedRegulars(api, ['Omelette']);
    await page.goto('/dinner');
    await page.getByRole('button', { name: 'Suggest dinners' }).click();

    await expect.poll(() => suggestionTitles(page)).toEqual(['Omelette']);
    await page.getByRole('button', { name: 'Review ingredients' }).click();
    await expect(page.getByRole('button', { name: 'Add 1 to the list' })).toBeVisible();

    // Back from review goes straight to the suggestions.
    await page.getByRole('button', { name: 'Back' }).click();
    await expect.poll(() => suggestionTitles(page)).toEqual(['Omelette']);
  });

  test('explains what to do when there are no regular recipes', async ({ page, api }) => {
    await api.addRecipe({ name: 'Occasional', ingredients: [{ name: 'Thing' }] });
    await page.goto('/dinner');
    await page.getByRole('button', { name: 'Suggest dinners' }).click();

    await expect(page.getByText('No regular recipes yet')).toBeVisible();
    await expect(page.getByRole('button', { name: /Next|Review ingredients/ })).toBeDisabled();
  });

  test('picks up where you left off after a reload', async ({ page, api }) => {
    await seedRegulars(api, ['Paella', 'Ramen']);
    await api.addRecurring({ name: 'Yoghurt' });
    await page.goto('/dinner');
    await countButton(page, 3).click();
    await page.getByRole('button', { name: 'Suggest dinners' }).click();
    await expect.poll(async () => (await suggestionTitles(page)).length).toBe(2);
    const shown = await suggestionTitles(page);

    await page.getByRole('button', { name: 'Next' }).click();
    await page.getByRole('checkbox', { name: /Yoghurt/ }).check();
    await page.reload();

    await expect(page.getByRole('checkbox', { name: /Yoghurt/ })).toBeChecked();
    await page.getByRole('button', { name: 'Back' }).click();
    await expect.poll(() => suggestionTitles(page)).toEqual(shown);

    // Cancelling throws the saved progress away.
    await page.getByRole('button', { name: 'Cancel' }).click();
    await page.goto('/dinner');
    await expect(page.getByRole('button', { name: 'Suggest dinners' })).toBeVisible();
  });

  test('does not suggest dinners that are already on the list', async ({ page, api }) => {
    const onList = await api.addRecipe({
      name: 'Already listed',
      regular: true,
      ingredients: [{ name: 'Beans' }],
    });
    await seedRegulars(api, ['Fresh idea']);
    await api.call('POST', `/recipes/${onList.id}/add-to-list`);

    await page.goto('/dinner');
    await page.getByRole('button', { name: 'Suggest dinners' }).click();
    await expect.poll(() => suggestionTitles(page)).toEqual(['Fresh idea']);
  });

  test('needs a connection to suggest dinners', async ({ page, context }) => {
    await page.goto('/dinner');
    await expect(page.getByRole('button', { name: 'Suggest dinners' })).toBeEnabled();

    await context.setOffline(true);
    await expect(page.getByRole('button', { name: 'Suggest dinners' })).toBeDisabled();
    await expect(page.getByText('Suggestions need a connection.')).toBeVisible();

    await context.setOffline(false);
    await expect(page.getByRole('button', { name: 'Suggest dinners' })).toBeEnabled();
  });
});
