import {
  test,
  expect,
  acceptNextDialog,
  dismissNextDialog,
  categoryGroup,
  nav,
} from '../support/fixtures.js';

/** A recipe card on the Recipes screen, found by its title. */
const recipeCard = (page, name) =>
  page.getByRole('link').filter({ has: page.getByRole('heading', { name, exact: true }) });

test.describe('Recipes', () => {
  test('shows an empty state with no recipes', async ({ page }) => {
    await page.goto('/recipes');
    await expect(page.getByRole('heading', { name: 'Recipes' })).toBeVisible();
    await expect(page.getByText('No recipes yet')).toBeVisible();
  });

  test('creates a recipe with ingredients', async ({ page, api }) => {
    await page.goto('/recipes');
    await page.getByRole('link', { name: /New Recipe/ }).click();
    await expect(page).toHaveURL(/\/recipes\/new$/);
    await expect(page.getByRole('heading', { name: 'New Recipe' })).toBeVisible();

    const save = page.getByRole('button', { name: 'Save' });
    await expect(save).toBeDisabled();
    await page.getByRole('textbox', { name: 'Recipe name' }).fill('Spaghetti bolognese');
    await expect(save).toBeEnabled();

    await page.getByRole('button', { name: 'Add your first ingredient' }).click();
    await page.getByRole('textbox', { name: 'Ingredient name' }).fill('Mince');
    await page.getByRole('textbox', { name: 'Ingredient quantity' }).fill('500g');
    await page
      .getByRole('combobox', { name: 'Ingredient category' })
      .selectOption({ label: 'Meat & Seafood' });

    // New ingredients are added to the top.
    await page.getByRole('button', { name: /Add ingredient/i }).click();
    await page.getByRole('textbox', { name: 'Ingredient name' }).first().fill('Spaghetti');

    await save.click();
    await expect(page).toHaveURL(/\/recipes$/);
    await expect(recipeCard(page, 'Spaghetti bolognese')).toBeVisible();

    const [recipe] = await api.recipes();
    const full = await api.call('GET', `/recipes/${recipe.id}`);
    expect(full.ingredients.map((i) => [i.name, i.amount])).toEqual([
      ['Spaghetti', null],
      ['Mince', '500g'],
    ]);
  });

  test('suggests an ingredient category it has learned', async ({ page, api }) => {
    await api.addItem({ name: 'Butter', category: 'Dairy & Eggs' });
    const dairyId = await api.categoryId('Dairy & Eggs');

    await page.goto('/recipes/new');
    await page.getByRole('button', { name: 'Add your first ingredient' }).click();
    await page.getByRole('textbox', { name: 'Ingredient name' }).fill('Butter');
    await page.getByRole('textbox', { name: 'Ingredient quantity' }).click(); // blur the name

    await expect(page.getByRole('combobox', { name: 'Ingredient category' })).toHaveValue(
      String(dairyId)
    );
  });

  test('removes an ingredient while editing', async ({ page }) => {
    await page.goto('/recipes/new');
    await page.getByRole('button', { name: 'Add your first ingredient' }).click();
    await page.getByRole('textbox', { name: 'Ingredient name' }).fill('Salt');
    await page.getByRole('button', { name: 'Remove ingredient' }).click();

    await expect(page.getByRole('textbox', { name: 'Ingredient name' })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Add your first ingredient' })).toBeVisible();
  });

  test('edits an existing recipe', async ({ page, api }) => {
    await api.addRecipe({
      name: 'Tacos',
      ingredients: [{ name: 'Tortillas' }, { name: 'Beef', amount: '400g' }],
    });
    await page.goto('/recipes');
    await recipeCard(page, 'Tacos').getByRole('heading', { name: 'Tacos' }).click();

    await expect(page).toHaveURL(/\/recipes\/\d+$/);
    await expect(page.getByRole('heading', { name: 'Edit Recipe' })).toBeVisible();
    await expect(page.getByRole('textbox', { name: 'Recipe name' })).toHaveValue('Tacos');
    await expect(page.getByRole('textbox', { name: 'Ingredient name' })).toHaveCount(2);

    await page.getByRole('textbox', { name: 'Recipe name' }).fill('Fish tacos');
    await page.getByRole('textbox', { name: 'Ingredient name' }).nth(1).fill('Fish');
    await page.getByRole('button', { name: 'Save' }).click();

    await expect(page).toHaveURL(/\/recipes$/);
    await expect(recipeCard(page, 'Fish tacos')).toBeVisible();
    await recipeCard(page, 'Fish tacos').getByRole('heading').click();
    await expect(page.getByRole('textbox', { name: 'Ingredient name' }).nth(1)).toHaveValue('Fish');
  });

  test('the back button leaves without saving', async ({ page, api }) => {
    await api.addRecipe({ name: 'Curry', ingredients: [{ name: 'Rice' }] });
    await page.goto('/recipes');
    await recipeCard(page, 'Curry').getByRole('heading').click();
    await page.getByRole('textbox', { name: 'Recipe name' }).fill('Something else');
    await page.getByRole('button', { name: 'Back to recipes' }).click();

    await expect(page).toHaveURL(/\/recipes$/);
    await expect(recipeCard(page, 'Curry')).toBeVisible();
    expect((await api.recipes()).map((r) => r.name)).toEqual(['Curry']);
  });

  test('keeps an unsaved new recipe when you switch tabs', async ({ page }) => {
    await page.goto('/recipes/new');
    await page.getByRole('textbox', { name: 'Recipe name' }).fill('Half-written pie');

    await nav(page, 'List').click();
    await expect(page).toHaveURL(/\/$/);
    await nav(page, 'Recipes').click();

    await expect(page).toHaveURL(/\/recipes\/new$/);
    await expect(page.getByRole('textbox', { name: 'Recipe name' })).toHaveValue('Half-written pie');

    // Leaving with the back button throws the draft away.
    await page.getByRole('button', { name: 'Back to recipes' }).click();
    await nav(page, 'List').click();
    await nav(page, 'Recipes').click();
    await expect(page).toHaveURL(/\/recipes$/);
  });

  test('marks and unmarks a recipe as a regular dinner', async ({ page, api }) => {
    await api.addRecipe({ name: 'Pizza', ingredients: [{ name: 'Dough' }] });
    await page.goto('/recipes');

    const card = recipeCard(page, 'Pizza');
    await card.getByRole('button', { name: 'Mark as regular dinner' }).click();
    await expect(card.getByRole('button', { name: 'Unmark as regular dinner' })).toHaveAttribute(
      'aria-pressed',
      'true'
    );
    await expect(page).toHaveURL(/\/recipes$/); // the star doesn't open the recipe
    await expect.poll(async () => (await api.recipes())[0].is_regular).toBeTruthy();

    await page.reload();
    await card.getByRole('button', { name: 'Unmark as regular dinner' }).click();
    await expect(card.getByRole('button', { name: 'Mark as regular dinner' })).toHaveAttribute(
      'aria-pressed',
      'false'
    );
    await expect.poll(async () => (await api.recipes())[0].is_regular).toBeFalsy();
  });

  test('sets the regular dinner option in the editor', async ({ page, api }) => {
    await page.goto('/recipes/new');
    await page.getByRole('textbox', { name: 'Recipe name' }).fill('Roast chicken');
    await page.getByRole('checkbox', { name: /Regular dinner/ }).check();
    await page.getByRole('button', { name: 'Save' }).click();

    await expect(
      recipeCard(page, 'Roast chicken').getByRole('button', { name: 'Unmark as regular dinner' })
    ).toBeVisible();
    expect((await api.recipes())[0].is_regular).toBeTruthy();
  });

  test('adds a recipe to the list and removes it again', async ({ page, api }) => {
    await api.addRecipe({
      name: 'Pancakes',
      ingredients: [
        { name: 'Flour', category: 'Pantry' },
        { name: 'Eggs', amount: '2', category: 'Dairy & Eggs' },
      ],
    });
    await page.goto('/recipes');

    const card = recipeCard(page, 'Pancakes');
    await card.getByRole('button', { name: 'Add', exact: true }).click();
    await expect(card.getByRole('button', { name: 'Added!' })).toBeVisible();
    await expect(page).toHaveURL(/\/recipes$/);
    await expect.poll(async () => (await api.items()).length).toBe(2);

    await nav(page, 'List').click();
    const pantry = categoryGroup(page, 'Pantry');
    await expect(pantry.getByRole('button', { name: 'Check Flour' })).toBeVisible();
    await expect(pantry.getByText('for Pancakes')).toBeVisible();
    await expect(categoryGroup(page, 'Dairy & Eggs').getByRole('button', { name: 'Check Eggs' })).toBeVisible();

    // Once on the list, the card's button shows "On list" and takes them off again.
    await nav(page, 'Recipes').click();
    await card.getByRole('button', { name: /On list/ }).click();
    await expect(card.getByRole('button', { name: /On list/ })).toHaveCount(0);
    await expect(card.getByRole('button', { name: 'Add', exact: true })).toBeVisible();
    await expect.poll(async () => (await api.items()).length).toBe(0);

    await nav(page, 'List').click();
    await expect(page.getByText('Your list is empty')).toBeVisible();
  });

  test('deletes a recipe from its editor after confirming', async ({ page, api }) => {
    await api.addRecipe({ name: 'Soup', ingredients: [{ name: 'Stock' }] });
    await page.goto('/recipes');

    // Delete lives in the recipe editor, not on the card.
    await recipeCard(page, 'Soup').getByRole('heading').click();
    dismissNextDialog(page);
    await page.getByRole('button', { name: 'Delete recipe' }).click();
    await expect(page).toHaveURL(/\/recipes\/\d+$/);
    expect(await api.recipes()).toHaveLength(1);

    acceptNextDialog(page);
    await page.getByRole('button', { name: 'Delete recipe' }).click();
    await expect(page).toHaveURL(/\/recipes$/);
    await expect(recipeCard(page, 'Soup')).toHaveCount(0);
    await expect(page.getByText('No recipes yet')).toBeVisible();
    expect(await api.recipes()).toHaveLength(0);
  });
});
