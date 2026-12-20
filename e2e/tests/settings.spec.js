import {
  test,
  expect,
  acceptNextDialog,
  dismissNextDialog,
  categoryGroup,
  nav,
} from '../support/fixtures.js';

const html = (page) => page.locator('html');

test.describe('Settings: appearance', () => {
  test('switches between light and dark and remembers the choice', async ({ page }) => {
    await page.emulateMedia({ colorScheme: 'light' });
    await page.goto('/settings');

    const system = page.getByRole('button', { name: 'System' });
    const dark = page.getByRole('button', { name: 'Dark' });
    const light = page.getByRole('button', { name: 'Light' });
    await expect(system).toHaveAttribute('aria-pressed', 'true');
    await expect(html(page)).not.toHaveClass(/\bdark\b/);

    await dark.click();
    await expect(dark).toHaveAttribute('aria-pressed', 'true');
    await expect(html(page)).toHaveClass(/\bdark\b/);

    await page.reload();
    await expect(page.getByRole('button', { name: 'Dark' })).toHaveAttribute('aria-pressed', 'true');
    await expect(html(page)).toHaveClass(/\bdark\b/);

    await light.click();
    await expect(html(page)).not.toHaveClass(/\bdark\b/);
  });

  test('System follows the device setting', async ({ page }) => {
    await page.emulateMedia({ colorScheme: 'dark' });
    await page.goto('/settings');
    await page.getByRole('button', { name: 'System' }).click();
    await expect(html(page)).toHaveClass(/\bdark\b/);

    await page.emulateMedia({ colorScheme: 'light' });
    await expect(html(page)).not.toHaveClass(/\bdark\b/);
  });
});

test.describe('Settings: recurring items', () => {
  const nameField = (page) => page.getByRole('textbox', { name: 'Recurring item name' });
  const row = (page, name) => page.getByRole('button', { name: new RegExp(`^${name}`) });

  test('shows a hint when there are none', async ({ page }) => {
    await page.goto('/settings');
    await expect(page.getByText('No recurring items yet')).toBeVisible();
  });

  test('adds a recurring item with quantity and category', async ({ page, api }) => {
    await page.goto('/settings');
    await nameField(page).fill('Milk');
    await page.getByRole('textbox', { name: 'Quantity' }).fill('2L');
    await page.getByRole('combobox', { name: 'Category' }).selectOption({ label: 'Dairy & Eggs' });
    await page.getByRole('button', { name: 'Add', exact: true }).first().click();

    await expect(row(page, 'Milk')).toContainText('2L');
    await expect(row(page, 'Milk')).toContainText('Dairy & Eggs');
    await expect(nameField(page)).toHaveValue('');
    expect(await api.recurring()).toEqual([
      expect.objectContaining({ name: 'Milk', amount: '2L' }),
    ]);
  });

  test('suggests a category it has learned', async ({ page, api }) => {
    await api.addItem({ name: 'Sourdough', category: 'Bakery' });
    const bakeryId = await api.categoryId('Bakery');
    await page.goto('/settings');

    await nameField(page).fill('Sourdough');
    await page.getByRole('textbox', { name: 'Quantity' }).click(); // blur the name
    await expect(page.getByRole('combobox', { name: 'Category' })).toHaveValue(String(bakeryId));
  });

  test('refuses a duplicate name, ignoring case and plurals', async ({ page, api }) => {
    await api.addRecurring({ name: 'Banana' });
    await page.goto('/settings');

    await nameField(page).fill('bananas');
    await page.getByRole('button', { name: 'Add', exact: true }).first().click();
    await expect(page.getByRole('alert')).toHaveText('"Banana" is already a recurring item');
    expect(await api.recurring()).toHaveLength(1);
  });

  test('edits a recurring item', async ({ page, api }) => {
    await api.addRecurring({ name: 'Eggs', amount: '6' });
    await page.goto('/settings');

    await row(page, 'Eggs').click();
    const quantity = page.getByRole('textbox', { name: 'Quantity' }).last();
    await quantity.fill('12');
    await page.getByRole('button', { name: 'Save' }).click();

    await expect(row(page, 'Eggs')).toContainText('12');
    await expect.poll(async () => (await api.recurring())[0].amount).toBe('12');
  });

  test('cancelling an edit keeps the old values', async ({ page, api }) => {
    await api.addRecurring({ name: 'Oats', amount: '1kg' });
    await page.goto('/settings');

    await row(page, 'Oats').click();
    await page.getByRole('textbox', { name: 'Quantity' }).last().fill('5kg');
    await page.getByRole('button', { name: 'Cancel' }).click();
    await expect(row(page, 'Oats')).toContainText('1kg');
  });

  test('deletes a recurring item after confirming', async ({ page, api }) => {
    await api.addRecurring({ name: 'Juice' });
    await page.goto('/settings');

    dismissNextDialog(page);
    await page.getByRole('button', { name: 'Delete Juice' }).click();
    await expect(row(page, 'Juice')).toBeVisible();

    acceptNextDialog(page);
    await page.getByRole('button', { name: 'Delete Juice' }).click();
    await expect(row(page, 'Juice')).toHaveCount(0);
    await expect.poll(async () => (await api.recurring()).length).toBe(0);
  });
});

test.describe('Settings: categories', () => {
  /** One category row in Settings (the row that holds its delete button). */
  const categoryRow = (page, name) =>
    page.getByRole('button', { name: `Delete ${name}`, exact: true }).locator('xpath=..');
  /** Category names in the order Settings shows them. */
  const categoryOrder = (page) =>
    page
      .getByRole('button', { name: /^Reorder / })
      .evaluateAll((buttons) =>
        buttons.map((b) => b.getAttribute('aria-label').replace(/^Reorder /, ''))
      );

  test('lists the default categories in order', async ({ page }) => {
    await page.goto('/settings');
    await expect.poll(() => categoryOrder(page)).toEqual([
      'Fruit & Vegetables',
      'Meat & Seafood',
      'Bakery',
      'Pantry',
      'Beverages',
      'Snacks',
      'Household Items',
      'Dairy & Eggs',
      'Frozen Foods',
      'Other',
    ]);
  });

  test('adds a category', async ({ page, api }) => {
    await page.goto('/settings');
    await page.getByRole('textbox', { name: 'New category name' }).fill('Baby');
    await page.getByRole('textbox', { name: 'New category name' }).press('Enter');

    await expect(page.getByRole('button', { name: 'Delete Baby' })).toBeVisible();
    await expect(page.getByRole('textbox', { name: 'New category name' })).toHaveValue('');
    expect((await api.categories()).map((c) => c.name)).toContain('Baby');
  });

  test('renames a category and the list follows', async ({ page, api }) => {
    await api.addItem({ name: 'Sparkling water', category: 'Beverages' });
    await page.goto('/settings');

    await categoryRow(page, 'Beverages').getByText('Beverages', { exact: true }).click();
    const input = page.getByRole('textbox', { name: 'Category name' });
    await input.fill('Drinks');
    await input.press('Enter');
    await expect(page.getByRole('button', { name: 'Delete Drinks' })).toBeVisible();

    await nav(page, 'List').click();
    await expect(
      categoryGroup(page, 'Drinks').getByRole('button', { name: 'Check Sparkling water' })
    ).toBeVisible();
  });

  test('Escape cancels a rename', async ({ page, api }) => {
    await page.goto('/settings');
    await categoryRow(page, 'Snacks').getByText('Snacks', { exact: true }).click();
    await page.getByRole('textbox', { name: 'Category name' }).fill('Treats');
    await page.getByRole('textbox', { name: 'Category name' }).press('Escape');

    await expect(categoryRow(page, 'Snacks').getByText('Snacks', { exact: true })).toBeVisible();
    expect((await api.categories()).map((c) => c.name)).toContain('Snacks');
  });

  test('deleting a category moves its items to Uncategorized', async ({ page, api }) => {
    await api.addItem({ name: 'Bin bags', category: 'Household Items' });
    await page.goto('/settings');

    dismissNextDialog(page);
    await page.getByRole('button', { name: 'Delete Household Items' }).click();
    await expect(page.getByRole('button', { name: 'Delete Household Items' })).toBeVisible();

    acceptNextDialog(page);
    await page.getByRole('button', { name: 'Delete Household Items' }).click();
    await expect(page.getByRole('button', { name: 'Delete Household Items' })).toHaveCount(0);

    await nav(page, 'List').click();
    await expect(
      categoryGroup(page, 'Uncategorized').getByRole('button', { name: 'Check Bin bags' })
    ).toBeVisible();
  });

  test('reorders categories by dragging and the list follows', async ({ page, api }) => {
    await api.addItem({ name: 'Apples', category: 'Fruit & Vegetables' });
    await api.addItem({ name: 'Steak', category: 'Meat & Seafood' });
    await page.goto('/settings');

    // Keyboard dragging: pick up, move down one, drop.
    await page.getByRole('button', { name: 'Reorder Fruit & Vegetables' }).focus();
    await page.keyboard.press('Space');
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Space');

    await expect.poll(async () => (await categoryOrder(page)).slice(0, 2)).toEqual([
      'Meat & Seafood',
      'Fruit & Vegetables',
    ]);
    await expect
      .poll(async () => (await api.categories()).slice(0, 2).map((c) => c.name))
      .toEqual(['Meat & Seafood', 'Fruit & Vegetables']);

    await nav(page, 'List').click();
    const groups = page.getByRole('group');
    await expect(groups.nth(0)).toHaveAccessibleName('Meat & Seafood');
    await expect(groups.nth(1)).toHaveAccessibleName('Fruit & Vegetables');
  });
});
