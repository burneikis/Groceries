import { createServer } from 'node:http';
import { test, expect, API_URL } from '../support/fixtures.js';

/**
 * Recipe import end to end: the test serves a recipe page itself, so no
 * real site is involved. The backend is started with
 * RECIPE_IMPORT_ALLOW_PRIVATE=true so it may fetch from this machine.
 */

const LAKSA = `<!doctype html><html><head><title>Chicken Laksa | Test Kitchen</title>
<script type="application/ld+json">{"@context":"https://schema.org","@graph":[{"@type":"WebPage"},{"@type":"Recipe",
"name":"Chicken Laksa","recipeYield":"4","recipeIngredient":["2 tbsp vegetable oil","1/2 cup laksa paste",
"500g chicken thighs, cut into pieces","2 x 400ml cans coconut milk","3 garlic cloves, finely chopped","Salt, to taste"]}]}</script>
</head><body><h1>Chicken Laksa</h1></body></html>`;

const BLOCKED = '<!doctype html><html><head><title>Just a moment...</title></head><body>Checking your browser</body></html>';

let server;
let base;

test.beforeAll(async () => {
  server = createServer((req, res) => {
    if (req.url.startsWith('/laksa')) {
      res.writeHead(200, { 'content-type': 'text/html' }).end(LAKSA);
    } else if (req.url.startsWith('/blocked')) {
      res.writeHead(200, { 'content-type': 'text/html' }).end(BLOCKED);
    } else {
      res.writeHead(404).end();
    }
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${server.address().port}`;
});

test.afterAll(async () => {
  await new Promise((resolve) => server.close(resolve));
});

const sheet = (page) => page.getByRole('dialog', { name: 'Import a recipe' });

test.describe('Recipe import', () => {
  test('imports a recipe from a link, reviewed before saving', async ({ page, api }) => {
    await page.goto('/recipes/new');
    await page.getByRole('button', { name: 'Import from a link' }).click();
    await sheet(page).getByRole('textbox', { name: 'Recipe link' }).fill(`${base}/laksa?utm_source=test`);
    await sheet(page).getByRole('button', { name: 'Read the recipe' }).click();

    await expect(page.getByRole('textbox', { name: 'Recipe name' })).toHaveValue('Chicken Laksa');
    await expect(sheet(page)).toBeHidden();
    await expect(page.getByText('Serves 4')).toBeVisible();
    const names = page.getByRole('textbox', { name: 'Ingredient name' });
    await expect(names).toHaveCount(4);
    await expect(names.nth(2)).toHaveValue('Coconut milk');
    await expect(page.getByRole('textbox', { name: 'Ingredient note' }).nth(3)).toHaveValue('finely chopped');
    await expect(page.getByRole('button', { name: 'Add back Vegetable oil' })).toBeVisible();
    expect(await api.recipes()).toEqual([]);

    // Double the recipe, then pick a different aisle for the coconut milk.
    for (let i = 0; i < 4; i++) await page.getByRole('button', { name: 'More servings' }).click();
    await expect(page.getByText('Serves 8')).toBeVisible();
    await expect(page.getByRole('textbox', { name: 'Ingredient quantity' }).first()).toHaveValue('1 cup');
    await page.getByRole('combobox', { name: 'Ingredient aisle' }).nth(2).selectOption({ label: 'Other' });

    await page.getByRole('button', { name: 'Save' }).click();
    await expect(page).toHaveURL(/\/recipes$/);

    const [saved] = await api.recipes();
    expect(saved).toMatchObject({ name: 'Chicken Laksa', servings: 8, source_url: `${base}/laksa` });

    // The aisle picked for coconut milk is learned for the list too.
    await page.goto('/');
    await page.getByRole('textbox', { name: 'Item name' }).fill('coconut milk');
    await page.getByRole('textbox', { name: 'Item name' }).press('Enter');
    await expect.poll(async () => (await api.items())[0]?.category_name).toBe('Other');
  });

  test('offers the paste box when a site refuses', async ({ page, api }) => {
    await page.goto('/recipes/new');
    await page.getByRole('button', { name: 'Import from a link' }).click();
    await sheet(page).getByRole('textbox', { name: 'Recipe link' }).fill(`${base}/blocked`);
    await sheet(page).getByRole('button', { name: 'Read the recipe' }).click();

    await expect(sheet(page).getByRole('alert')).toContainText('doesn’t let the app read it');
    await sheet(page).getByRole('textbox', { name: 'Name for the pasted recipe' }).fill('Omelette');
    await sheet(page).getByRole('textbox', { name: 'Ingredient list' }).fill('3 eggs\n50 g cheddar, grated\nMethod\nWhisk the eggs.');
    await sheet(page).getByRole('button', { name: 'Read the ingredients' }).click();

    await expect(page.getByRole('textbox', { name: 'Recipe name' })).toHaveValue('Omelette');
    await expect(page.getByRole('textbox', { name: 'Ingredient name' })).toHaveCount(2);
    await page.getByRole('button', { name: 'Save' }).click();
    await expect(page).toHaveURL(/\/recipes$/);
    expect((await api.recipes()).map((r) => r.name)).toEqual(['Omelette']);
  });

  test('reviews a recipe sent from the share sheet', async ({ page, api, request }) => {
    const ld = LAKSA.match(/<script[^>]*>([\s\S]*?)<\/script>/)[1];
    const res = await request.post(`${API_URL}/api/recipe-imports`, {
      data: { url: `${base}/laksa`, title: 'Chicken Laksa', ld_json: [ld] },
    });
    expect(res.status()).toBe(201);

    await page.goto('/recipes');
    await expect(page.getByText('1 recipe to review')).toBeVisible();
    await page.getByRole('button', { name: 'Review' }).click();
    await expect(page.getByRole('textbox', { name: 'Recipe name' })).toHaveValue('Chicken Laksa');
    await page.getByRole('button', { name: 'Save' }).click();
    await expect(page).toHaveURL(/\/recipes$/);
    await expect(page.getByText(/to review/)).toBeHidden();
    expect((await api.recipes()).map((r) => r.name)).toEqual(['Chicken Laksa']);
  });
});
