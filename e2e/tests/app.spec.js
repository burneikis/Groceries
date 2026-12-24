import { expect, nav, syncStatus, test } from '../support/fixtures.js';

test.describe('Navigation', () => {
  test('moves between List, Recipes and Settings', async ({ page }) => {
    // Each screen is identified by what you can do there, not by its title,
    // so a header redesign doesn't break this.
    await page.goto('/');
    await expect(page.getByRole('textbox', { name: 'Item name' })).toBeVisible();

    await nav(page, 'Recipes').click();
    await expect(page).toHaveURL(/\/recipes$/);
    await expect(page.getByRole('link', { name: /New Recipe/ })).toBeVisible();

    await nav(page, 'Settings').click();
    await expect(page).toHaveURL(/\/settings$/);
    await expect(page.getByRole('textbox', { name: 'Recurring item name' })).toBeVisible();

    await nav(page, 'List').click();
    await expect(page).toHaveURL(/\/$/);
    await expect(page.getByRole('textbox', { name: 'Item name' })).toBeVisible();
  });

  test('slides to the new tab, leaving only that screen, at the top', async ({ page, api }) => {
    for (let i = 1; i <= 30; i++) await api.addItem({ name: `Thing ${i}`, category: 'Dairy & Eggs' });
    await page.goto('/');
    await expect(page.getByRole('button', { name: 'Check Thing 30', exact: true })).toBeVisible();
    await page.evaluate(() => window.scrollTo(0, 400));
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(400);

    // Hold the slide at its first frame to look at it.
    const hold = await page.addStyleTag({
      content: 'main > * { animation-play-state: paused !important; }',
    });
    await nav(page, 'Settings').click();
    const screens = page.locator('main > *');
    await expect(screens).toHaveCount(2);
    const width = page.viewportSize().width;
    const held = await screens.evaluateAll((els) =>
      els.map((el) => ({ x: el.getBoundingClientRect().x, scrollTop: el.scrollTop, inert: el.inert }))
    );
    expect(held).toEqual([
      { x: 0, scrollTop: 400, inert: true },
      { x: width, scrollTop: 0, inert: false },
    ]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);

    await hold.evaluate((el) => el.remove());
    await expect(screens).toHaveCount(1);
    await expect(page.getByRole('textbox', { name: 'Recurring item name' })).toBeVisible();
    await expect(page.getByPlaceholder('Item name')).toHaveCount(0);
    expect(await page.evaluate(() => window.scrollY)).toBe(0);

    await page.goBack();
    await expect(page.getByRole('textbox', { name: 'Item name' })).toBeVisible();
    await expect(screens).toHaveCount(1);
  });

  test('marks the current tab', async ({ page }) => {
    await page.goto('/settings');
    await expect(nav(page, 'Settings')).toHaveAttribute('aria-current', 'page');
    await expect(nav(page, 'List')).not.toHaveAttribute('aria-current', 'page');
  });

  test('sends unknown addresses to the list', async ({ page }) => {
    await page.goto('/no-such-page');
    await expect(page).toHaveURL(/\/$/);
  });
});

test.describe('Shared list across devices', () => {
  test('changes on one phone show up on another without a reload', async ({ page, browser }, testInfo) => {
    const other = await browser.newContext({
      baseURL: testInfo.project.use.baseURL,
      serviceWorkers: 'block',
    });
    const otherPage = await other.newPage();
    try {
      await page.goto('/');
      await otherPage.goto('/');
      await expect(otherPage.getByText('Your list is empty')).toBeVisible();
      // Give the second phone's live connection a moment to open.
      await otherPage.waitForTimeout(500);

      await page.getByRole('textbox', { name: 'Item name' }).fill('Avocados');
      await page.getByRole('textbox', { name: 'Item name' }).press('Enter');
      await expect(otherPage.getByRole('button', { name: 'Check Avocados' })).toBeVisible();

      await otherPage.getByRole('button', { name: 'Check Avocados' }).click();
      await expect(page.getByRole('button', { name: 'Uncheck Avocados' })).toBeVisible();
    } finally {
      await other.close();
    }
  });
});

test.describe('Offline', () => {
  test('keeps working offline and syncs when the connection is back', async ({ page, context, api }) => {
    await api.addItem({ name: 'Butter', category: 'Dairy & Eggs' });
    await page.goto('/');
    await expect(page.getByRole('button', { name: 'Check Butter' })).toBeVisible();

    await context.setOffline(true);
    await expect(page.getByText('Offline', { exact: true })).toBeVisible();

    await page.getByRole('textbox', { name: 'Item name' }).fill('Jam');
    await page.getByRole('textbox', { name: 'Item name' }).press('Enter');
    await expect(page.getByRole('button', { name: 'Check Jam' })).toBeVisible();
    await page.getByRole('button', { name: 'Check Butter' }).click();
    await expect(page.getByRole('button', { name: 'Uncheck Butter' })).toBeVisible();

    // Nothing has reached the server yet.
    expect((await api.items()).map((i) => i.name)).toEqual(['Butter']);

    await context.setOffline(false);
    await expect
      .poll(async () => (await api.items()).map((i) => [i.name, Boolean(i.checked)]).sort())
      .toEqual([
        ['Butter', true],
        ['Jam', false],
      ]);
    await expect(syncStatus(page)).toHaveCount(0);

    await page.reload();
    await expect(page.getByRole('button', { name: 'Check Jam' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Uncheck Butter' })).toBeVisible();
  });
});

test.describe('Sync status', () => {
  test('shows the connection at the top of the list only when it matters', async ({ page, context }) => {
    await page.goto('/');
    await expect(page.getByText('Your list is empty')).toBeVisible();

    // In sync: no status, and no date either.
    await expect(syncStatus(page)).toHaveCount(0);
    const today = await page.evaluate(() =>
      new Date().toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' })
    );
    await expect(page.getByText(today)).toHaveCount(0);

    await context.setOffline(true);
    await expect(page.getByText('Offline', { exact: true })).toBeVisible();

    await page.getByRole('textbox', { name: 'Item name' }).fill('Jam');
    await page.getByRole('textbox', { name: 'Item name' }).press('Enter');
    await page.getByRole('textbox', { name: 'Item name' }).fill('Tea');
    await page.getByRole('textbox', { name: 'Item name' }).press('Enter');
    await expect(page.getByText('Offline, 2 changes waiting')).toBeVisible();
    // The list says it in its header, so the floating notice stays away here.
    await expect(page.getByText('You are offline')).toHaveCount(0);

    await context.setOffline(false);
    await expect(page.getByText('Syncing', { exact: true })).toBeVisible();
    await expect(syncStatus(page)).toHaveCount(0);
  });

  test('keeps the floating notice on the other screens', async ({ page, context }) => {
    await page.goto('/recipes');
    await context.setOffline(true);
    await expect(page.getByText('You are offline')).toBeVisible();
    await context.setOffline(false);
  });
});

test.describe('Errors', () => {
  test('shows a server error and lets you dismiss it', async ({ page }) => {
    await page.route('**/api/items', (route) =>
      route.request().method() === 'GET'
        ? route.fulfill({ status: 500, json: { error: 'Database unavailable' } })
        : route.continue()
    );
    await page.goto('/');

    await expect(page.getByText('Database unavailable')).toBeVisible();
    await page.getByRole('button', { name: 'Dismiss error' }).click();
    await expect(page.getByText('Database unavailable')).toHaveCount(0);
  });
});
