import {
  test,
  expect,
  acceptNextDialog,
  dismissNextDialog,
  categoryGroup,
  itemOrder,
  dragOnto,
  recordRows,
  framesInBetween,
} from '../support/fixtures.js';

test.describe('Grocery list', () => {
  test('shows an empty state when there is nothing on the list', async ({ page }) => {
    await page.goto('/');
    await expect(page.getByText('Your list is empty')).toBeVisible();
  });

  test('adds an item with the Add button', async ({ page, api }) => {
    await page.goto('/');
    const name = page.getByRole('textbox', { name: 'Item name' });
    const add = page.getByRole('button', { name: 'Add', exact: true });

    await expect(add).toBeDisabled();
    await name.fill('Bananas');
    await add.click();

    await expect(page.getByRole('button', { name: 'Check Bananas' })).toBeVisible();
    await expect(name).toHaveValue('');
    await expect(page.getByText('Your list is empty')).toHaveCount(0);
    expect((await api.items()).map((i) => i.name)).toEqual(['Bananas']);
  });

  test('adds an item by pressing Enter', async ({ page }) => {
    await page.goto('/');
    await page.getByRole('textbox', { name: 'Item name' }).fill('Apples');
    await page.getByRole('textbox', { name: 'Item name' }).press('Enter');
    await expect(page.getByRole('button', { name: 'Check Apples' })).toBeVisible();
  });

  test('adds an item with a quantity', async ({ page, api }) => {
    await page.goto('/');
    await page.getByRole('button', { name: 'Add quantity' }).click();
    await page.getByRole('textbox', { name: 'Item name' }).fill('Milk');
    await page.getByRole('textbox', { name: 'Quantity' }).fill('2L');
    await page.getByRole('button', { name: 'Add', exact: true }).click();

    await expect(page.getByText('2L', { exact: true })).toBeVisible();
    // The quantity field folds away again after adding.
    await expect(page.getByRole('textbox', { name: 'Quantity' })).toHaveCount(0);
    const [milk] = await api.items();
    expect(milk).toMatchObject({ name: 'Milk', amount: '2L' });
  });

  test('new items without a known aisle go under idk', async ({ page }) => {
    await page.goto('/');
    await page.getByRole('textbox', { name: 'Item name' }).fill('Mystery thing');
    await page.getByRole('textbox', { name: 'Item name' }).press('Enter');
    await expect(
      categoryGroup(page, 'idk').getByRole('button', { name: 'Check Mystery thing' })
    ).toBeVisible();
  });

  test('files an item under the category it was given before', async ({ page, api }) => {
    // Adding Milk to Dairy once teaches the app where milk goes.
    const milk = await api.addItem({ name: 'Milk', category: 'Dairy & Eggs' });
    await api.call('DELETE', `/items/${milk.id}`);

    await page.goto('/');
    await page.getByRole('textbox', { name: 'Item name' }).fill('milk');
    await page.getByRole('textbox', { name: 'Item name' }).press('Enter');

    await expect(
      categoryGroup(page, 'Dairy & Eggs').getByRole('button', { name: 'Check milk' })
    ).toBeVisible();
  });

  test('files a new item in the aisle picked while adding', async ({ page }) => {
    await page.goto('/');
    await page.getByRole('textbox', { name: 'Item name' }).fill('Crumpets');
    await page.getByRole('combobox', { name: 'Aisle for Crumpets' }).selectOption({ label: 'Bakery' });
    await page.getByRole('button', { name: 'Add', exact: true }).click();

    await expect(
      categoryGroup(page, 'Bakery').getByRole('button', { name: 'Check Crumpets' })
    ).toBeVisible();
  });

  test('groups items by category in the category order', async ({ page, api }) => {
    await api.addItem({ name: 'Cheese', category: 'Dairy & Eggs' });
    await api.addItem({ name: 'Carrots', category: 'Fruit & Vegetables' });
    await api.addItem({ name: 'Bread', category: 'Bakery' });
    await page.goto('/');

    const groups = page.getByRole('group');
    await expect(groups).toHaveCount(3);
    // Default order: Fruit & Vegetables (1), Bakery (3), Dairy & Eggs (8).
    await expect(groups.nth(0)).toHaveAccessibleName('Fruit & Vegetables');
    await expect(groups.nth(1)).toHaveAccessibleName('Bakery');
    await expect(groups.nth(2)).toHaveAccessibleName('Dairy & Eggs');
  });

  test('ticks an item off and back on', async ({ page, api }) => {
    await api.addItem({ name: 'Eggs', category: 'Dairy & Eggs' });
    await page.goto('/');

    await page.getByRole('button', { name: 'Check Eggs' }).click();
    const uncheck = page.getByRole('button', { name: 'Uncheck Eggs' });
    await expect(uncheck).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByRole('button', { name: 'Clear 1 ticked' })).toBeVisible();
    await expect.poll(async () => (await api.items())[0].checked).toBeTruthy();

    await uncheck.click();
    await expect(page.getByRole('button', { name: 'Check Eggs' })).toHaveAttribute('aria-pressed', 'false');
    await expect(page.getByRole('button', { name: /Clear \d+ ticked/ })).toHaveCount(0);
    await expect.poll(async () => (await api.items())[0].checked).toBeFalsy();
  });

  test('ticked items move to the bottom of their category', async ({ page, api }) => {
    await api.addItem({ name: 'Bread', category: 'Bakery' });
    await api.addItem({ name: 'Rolls', category: 'Bakery' });
    await api.addItem({ name: 'Bagels', category: 'Bakery' });
    await page.goto('/');

    const bakery = categoryGroup(page, 'Bakery');
    await expect.poll(() => itemOrder(bakery)).toEqual(['Bread', 'Rolls', 'Bagels']);

    await bakery.getByRole('button', { name: 'Check Bread' }).click();
    await expect(bakery.getByRole('button', { name: 'Uncheck Bread' })).toBeVisible();
    await expect.poll(() => itemOrder(bakery)).toEqual(['Rolls', 'Bagels', 'Bread']);
  });

  test.describe('moving ticked items', () => {
    /** Milk, Eggs, Butter to get; Yogurt then Cream ticked. */
    const seed = async (page, api) => {
      const items = {};
      for (const name of ['Milk', 'Eggs', 'Butter', 'Yogurt', 'Cream']) {
        items[name] = await api.addItem({ name, category: 'Dairy & Eggs' });
      }
      await api.checkItem(items.Cream.id);
      await api.checkItem(items.Yogurt.id);
      await page.goto('/');
      await expect(page.getByRole('button', { name: 'Check Milk' })).toBeVisible();
      await page.waitForTimeout(600); // the screen itself rises in
      return items;
    };

    test('a ticked item slides down and the rows under it close up', async ({ page, api }) => {
      await seed(page, api);
      const seen = await recordRows(page, ['Milk', 'Eggs', 'Butter', 'Yogurt'], () =>
        page.getByRole('button', { name: 'Check Milk' }).click()
      );

      expect(await itemOrder(categoryGroup(page, 'Dairy & Eggs'))).toEqual(
        ['Eggs', 'Butter', 'Milk', 'Yogurt', 'Cream']
      );
      for (const name of ['Milk', 'Eggs', 'Butter']) {
        expect(framesInBetween(seen[name]), `${name} slides`).toBeGreaterThan(3);
        expect(seen[name].sameRow, `${name} is not rebuilt`).toBe(true);
      }
      // Nothing that keeps its place may twitch.
      expect(new Set(seen.Yogurt.tops).size).toBe(1);
    });

    test('an unticked item slides back up', async ({ page, api }) => {
      await seed(page, api);
      await page.getByRole('button', { name: 'Uncheck Cream' }).scrollIntoViewIfNeeded();
      const seen = await recordRows(page, ['Cream', 'Yogurt'], () =>
        page.getByRole('button', { name: 'Uncheck Cream' }).click()
      );
      expect(seen.Cream.tops.at(-1)).toBeLessThan(seen.Cream.tops[0]);
      for (const name of ['Cream', 'Yogurt']) {
        expect(framesInBetween(seen[name]), `${name} slides`).toBeGreaterThan(3);
        expect(seen[name].sameRow).toBe(true);
      }
    });

    test('the list keeps still while a tick is being saved', async ({ page, api }) => {
      await seed(page, api);
      await page.route('**/api/items/*/check', async (route) => {
        await new Promise((resolve) => setTimeout(resolve, 1_000));
        await route.continue();
      });
      const seen = await recordRows(
        page,
        ['Milk', 'Yogurt'],
        async () => {
          await page.getByRole('button', { name: 'Check Milk' }).click();
          await expect(page.getByText('Syncing', { exact: true })).toBeVisible();
        },
        2_000
      );
      await expect(page.getByText('Syncing', { exact: true })).toHaveCount(0);
      expect(new Set(seen.Yogurt.tops).size).toBe(1);
      // Milk only ever moves down.
      expect(seen.Milk.tops).toEqual([...seen.Milk.tops].sort((a, b) => a - b));
    });

    test('a change from another phone does not interrupt a slide', async ({ page, api }) => {
      const items = await seed(page, api);
      const seen = await recordRows(page, ['Milk', 'Butter'], async () => {
        await page.getByRole('button', { name: 'Check Milk' }).click();
        await expect(page.getByRole('button', { name: 'Uncheck Milk' })).toBeVisible();
        await api.checkItem(items.Butter.id);
      });
      expect(await itemOrder(categoryGroup(page, 'Dairy & Eggs'))).toEqual(
        ['Eggs', 'Butter', 'Milk', 'Yogurt', 'Cream']
      );
      expect(framesInBetween(seen.Milk)).toBeGreaterThan(3);
      expect(seen.Milk.tops).toEqual([...seen.Milk.tops].sort((a, b) => a - b));
      expect(seen.Butter.sameRow).toBe(true);
    });

    test('items move without sliding when less motion is asked for', async ({ page, api }) => {
      await page.emulateMedia({ reducedMotion: 'reduce' });
      await seed(page, api);
      const seen = await recordRows(page, ['Milk', 'Eggs'], () =>
        page.getByRole('button', { name: 'Check Milk' }).click()
      );
      expect(seen.Milk.tops.at(-1)).toBeGreaterThan(seen.Milk.tops[0]);
      expect(framesInBetween(seen.Milk)).toBe(0);
      expect(framesInBetween(seen.Eggs)).toBe(0);
    });
  });

  test('edits an item name, quantity and category', async ({ page, api }) => {
    await api.addItem({ name: 'Chese', category: 'Pantry' });
    await page.goto('/');

    await page.getByText('Chese', { exact: true }).click();
    await page.getByRole('textbox', { name: 'Item name' }).last().fill('Cheese');
    await page.getByRole('textbox', { name: 'Quantity' }).fill('500g');
    await page.getByRole('radio', { name: 'Dairy & Eggs' }).check();
    await page.getByRole('button', { name: 'Save' }).click();

    const dairy = categoryGroup(page, 'Dairy & Eggs');
    await expect(dairy.getByRole('button', { name: 'Check Cheese' })).toBeVisible();
    await expect(dairy.getByText('500g')).toBeVisible();
    await expect(categoryGroup(page, 'Pantry')).toHaveCount(0);

    const [cheese] = await api.items();
    expect(cheese).toMatchObject({ name: 'Cheese', amount: '500g' });
  });

  test('cancelling an edit keeps the item as it was', async ({ page, api }) => {
    await api.addItem({ name: 'Rice', category: 'Pantry' });
    await page.goto('/');

    await page.getByText('Rice', { exact: true }).click();
    await page.getByRole('textbox', { name: 'Item name' }).last().fill('Noodles');
    await page.getByRole('button', { name: 'Cancel' }).click();

    await expect(page.getByRole('button', { name: 'Check Rice' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Check Noodles' })).toHaveCount(0);
  });

  test('deletes an item after confirming', async ({ page, api }) => {
    await api.addItem({ name: 'Chips', category: 'Snacks' });
    await page.goto('/');

    // Delete lives in the item's edit sheet.
    // It asks again inside the sheet, not in a second dialog.
    await page.getByText('Chips', { exact: true }).click();
    await page.getByRole('button', { name: 'Delete item' }).click();
    await page.getByRole('button', { name: 'Keep' }).click();
    await page.getByRole('button', { name: 'Cancel' }).click();
    await expect(page.getByRole('button', { name: 'Check Chips' })).toBeVisible();

    await page.getByText('Chips', { exact: true }).click();
    await page.getByRole('button', { name: 'Delete item' }).click();
    await page.getByRole('button', { name: 'Delete', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Check Chips' })).toHaveCount(0);
    await expect.poll(async () => (await api.items()).length).toBe(0);
  });

  test('clears every ticked item at once', async ({ page, api }) => {
    const a = await api.addItem({ name: 'Apples', category: 'Fruit & Vegetables' });
    const b = await api.addItem({ name: 'Pears', category: 'Fruit & Vegetables' });
    await api.addItem({ name: 'Plums', category: 'Fruit & Vegetables' });
    await api.checkItem(a.id);
    await api.checkItem(b.id);
    await page.goto('/');

    dismissNextDialog(page);
    await page.getByRole('button', { name: 'Clear 2 ticked' }).click();
    await expect(page.getByRole('button', { name: 'Uncheck Apples' })).toBeVisible();

    acceptNextDialog(page);
    await page.getByRole('button', { name: 'Clear 2 ticked' }).click();
    await expect(page.getByRole('button', { name: 'Uncheck Apples' })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Uncheck Pears' })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Check Plums' })).toBeVisible();

    await page.reload();
    await expect(page.getByRole('button', { name: 'Check Plums' })).toBeVisible();
    expect((await api.items()).map((i) => i.name)).toEqual(['Plums']);
  });

  test('collapses and expands a category', async ({ page, api }) => {
    await api.addItem({ name: 'Ice cream', category: 'Frozen Foods' });
    await page.goto('/');

    const frozen = categoryGroup(page, 'Frozen Foods');
    const header = frozen.getByRole('button', { name: /Frozen Foods/ });
    await expect(header).toHaveAttribute('aria-expanded', 'true');

    await header.click();
    await expect(header).toHaveAttribute('aria-expanded', 'false');
    await expect(frozen.getByRole('button', { name: 'Check Ice cream' })).toHaveCount(0);

    await header.click();
    await expect(header).toHaveAttribute('aria-expanded', 'true');
    await expect(frozen.getByRole('button', { name: 'Check Ice cream' })).toBeVisible();
  });

  test('puts a repeated item next to the first one', async ({ page, api }) => {
    await api.addItem({ name: 'Tomatoes', category: 'Fruit & Vegetables' });
    await api.addItem({ name: 'Lettuce', category: 'Fruit & Vegetables' });
    await page.goto('/');

    await page.getByRole('textbox', { name: 'Item name' }).fill('Tomato');
    await page.getByRole('textbox', { name: 'Item name' }).press('Enter');

    const veg = categoryGroup(page, 'Fruit & Vegetables');
    await expect.poll(() => itemOrder(veg)).toEqual(['Tomatoes', 'Tomato', 'Lettuce']);
  });

  test('reorders items within a category by dragging', async ({ page, api }) => {
    await api.addItem({ name: 'Bread', category: 'Bakery' });
    await api.addItem({ name: 'Rolls', category: 'Bakery' });
    await page.goto('/');

    const bakery = categoryGroup(page, 'Bakery');
    await expect.poll(() => itemOrder(bakery)).toEqual(['Bread', 'Rolls']);

    await dragOnto(page, bakery.getByRole('button', { name: 'Reorder Bread' }), bakery.getByRole('button', { name: 'Reorder Rolls' }));

    await expect.poll(() => itemOrder(bakery)).toEqual(['Rolls', 'Bread']);
    await page.reload();
    await expect.poll(() => itemOrder(categoryGroup(page, 'Bakery'))).toEqual(['Rolls', 'Bread']);
  });

  test('keeps the list after a reload', async ({ page }) => {
    await page.goto('/');
    await page.getByRole('textbox', { name: 'Item name' }).fill('Coffee');
    await page.getByRole('textbox', { name: 'Item name' }).press('Enter');
    await expect(page.getByRole('button', { name: 'Check Coffee' })).toBeVisible();

    await page.reload();
    await expect(page.getByRole('button', { name: 'Check Coffee' })).toBeVisible();
  });
});
