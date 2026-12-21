import { categoryGroup, expect, test } from '../support/fixtures.js';

/**
 * Shopping with the signal dropping in and out.
 *
 * Each test breaks the connection in one of the ways a phone in a shop sees
 * it, using Playwright's request routing and offline switch, and checks that
 * every change still reaches the server exactly once and the phones agree.
 */

/** Names of the items on the server, sorted. */
const serverNames = async (api) => (await api.items()).map((i) => i.name).sort();

const addItem = async (page, name) => {
  await page.getByRole('textbox', { name: 'Item name' }).first().fill(name);
  await page.getByRole('textbox', { name: 'Item name' }).first().press('Enter');
};

/**
 * Lets a test make the page's live stream go quiet without closing, the way
 * a phone's connection dies when it loses signal or iOS suspends the app:
 * the stream still looks open, but nothing more arrives on it.
 */
const deadStreamSupport = () => {
  const Real = window.EventSource;
  window.__streams = [];
  window.__killStreams = () => window.__streams.forEach((s) => { s.__dead = true; });
  window.EventSource = class extends Real {
    constructor(...args) {
      super(...args);
      window.__streams.push(this);
    }
    set onmessage(handler) {
      super.onmessage = handler && ((event) => { if (!this.__dead) handler.call(this, event); });
    }
    get onmessage() {
      return super.onmessage;
    }
    addEventListener(type, handler, options) {
      return super.addEventListener(type, (event) => { if (!this.__dead) handler.call(this, event); }, options);
    }
  };
};

/** A second phone sharing the list. */
async function secondPhone(browser, testInfo) {
  const context = await browser.newContext({
    baseURL: testInfo.project.use.baseURL,
    serviceWorkers: 'block',
  });
  await context.addInitScript(deadStreamSupport);
  return { context, page: await context.newPage() };
}

test.describe('Patchy signal', () => {
  test('adds an item once when the answer is lost on the way back', async ({ page, api }) => {
    // The add reaches the server, but the phone never hears back. The phone
    // retries later; the server must recognise the retry.
    let lost = false;
    await page.route('**/api/items', async (route) => {
      if (route.request().method() === 'POST' && !lost) {
        lost = true;
        await route.fetch(); // the server does the add...
        return route.abort('connectionreset'); // ...the answer is lost
      }
      return route.continue();
    });

    await page.goto('/');
    await addItem(page, 'Jam');

    await expect(page.getByRole('button', { name: 'Check Jam' })).toBeVisible();
    await expect.poll(() => serverNames(api), { timeout: 15_000 }).toEqual(['Jam']);
    // Give the retry time to land, then check it did not add a second Jam.
    await expect(page.getByText(/pending change|will sync/)).toHaveCount(0, { timeout: 15_000 });
    expect(await serverNames(api)).toEqual(['Jam']);
    await expect(page.getByRole('button', { name: 'Check Jam' })).toHaveCount(1);
  });

  test('shows a new item at once and saves it when a hanging request gives up', async ({ page, api }) => {
    test.setTimeout(45_000);
    let first = true;
    await page.route('**/api/items', async (route) => {
      if (route.request().method() === 'POST' && first) {
        first = false;
        return; // one bar of signal: this request never answers
      }
      return route.continue();
    });

    await page.goto('/');
    await addItem(page, 'Bread');

    // On the list straight away, and the field is free for the next item.
    await expect(page.getByRole('button', { name: 'Check Bread' })).toBeVisible({ timeout: 1_000 });
    await expect(page.getByRole('textbox', { name: 'Item name' }).first()).toHaveValue('');

    // After the app gives up on the hanging request, the retry saves it.
    await expect.poll(() => serverNames(api), { timeout: 25_000 }).toEqual(['Bread']);
    await expect(page.getByRole('button', { name: 'Check Bread' })).toHaveCount(1);
  });

  test('keeps a tick made just before the app is closed mid-request', async ({ page, api }) => {
    const butter = await api.addItem({ name: 'Butter', category: 'Dairy & Eggs' });
    await page.goto('/');
    await expect(page.getByRole('button', { name: 'Check Butter' })).toBeVisible();

    // The tick is sent, but the request hangs and the app is killed.
    let hung = false;
    await page.route(`**/api/items/${butter.id}/check`, (route) => {
      if (hung) return route.continue();
      hung = true; // never answered, never reaches the server
    });
    await page.getByRole('button', { name: 'Check Butter' }).click();
    await expect(page.getByRole('button', { name: 'Uncheck Butter' })).toBeVisible();
    expect(hung).toBe(true);
    expect((await api.items())[0].checked).toBe(0);

    await page.reload();

    await expect
      .poll(async () => (await api.items()).find((i) => i.name === 'Butter').checked)
      .toBe(1);
    await expect(page.getByRole('button', { name: 'Uncheck Butter' })).toBeVisible();
  });

  test('does not take a shop Wi-Fi login page for a saved change', async ({ page, api }) => {
    let portal = true;
    await page.route('**/api/items', async (route) => {
      if (route.request().method() === 'POST' && portal) {
        portal = false;
        return route.fulfill({
          status: 200,
          contentType: 'text/html',
          body: '<html><body>Welcome to Shop Wi-Fi. Accept the terms to continue.</body></html>',
        });
      }
      return route.continue();
    });

    await page.goto('/');
    await addItem(page, 'Tea');

    await expect(page.getByRole('button', { name: 'Check Tea' })).toBeVisible();
    await expect.poll(() => serverNames(api), { timeout: 15_000 }).toEqual(['Tea']);
    await expect(page.getByRole('button', { name: 'Check Tea' })).toHaveCount(1);
  });

  test('keeps trying when the server is briefly down behind its proxy', async ({ page, api }) => {
    let failures = 2;
    await page.route('**/api/items', async (route) => {
      if (route.request().method() === 'POST' && failures > 0) {
        failures--;
        return route.fulfill({ status: 502, contentType: 'text/html', body: 'Bad Gateway' });
      }
      return route.continue();
    });

    await page.goto('/');
    await addItem(page, 'Rice');

    await expect(page.getByRole('button', { name: 'Check Rice' })).toBeVisible();
    await expect.poll(() => serverNames(api), { timeout: 20_000 }).toEqual(['Rice']);
  });

  test('sends offline changes in order, including ones on items added offline', async ({ page, context, api }) => {
    await page.goto('/');
    await expect(page.getByText('Your list is empty')).toBeVisible();

    await context.setOffline(true);
    await expect(page.getByText('You are offline')).toBeVisible();

    await addItem(page, 'Milk');
    await addItem(page, 'Eggs');
    await page.getByRole('button', { name: 'Check Milk' }).click();
    await expect(page.getByText(/3 changes will sync/)).toBeVisible();

    await context.setOffline(false);

    await expect
      .poll(async () => (await api.items()).map((i) => [i.name, Boolean(i.checked)]).sort(), { timeout: 15_000 })
      .toEqual([
        ['Eggs', false],
        ['Milk', true],
      ]);
    await expect(page.getByText(/pending change|will sync/)).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Uncheck Milk' })).toHaveCount(1);
    await expect(page.getByRole('button', { name: 'Check Eggs' })).toHaveCount(1);
  });

  test('catches up with the other phone after the connection comes back', async ({ page, browser, api }, testInfo) => {
    await api.addItem({ name: 'Butter', category: 'Dairy & Eggs' });
    const other = await secondPhone(browser, testInfo);
    try {
      await page.goto('/');
      await other.page.goto('/');
      await expect(other.page.getByRole('button', { name: 'Check Butter' })).toBeVisible();

      // The second phone loses signal; its live stream dies quietly.
      await other.page.evaluate(() => window.__killStreams());
      await other.context.setOffline(true);
      await expect(other.page.getByText('You are offline')).toBeVisible();

      await addItem(page, 'Eggs');
      await page.getByRole('button', { name: 'Check Butter' }).click();
      await expect.poll(() => serverNames(api)).toEqual(['Butter', 'Eggs']);
      await expect.poll(async () => (await api.items()).find((i) => i.name === 'Butter').checked).toBe(1);
      await expect(other.page.getByRole('button', { name: 'Check Eggs' })).toHaveCount(0);

      // Back in range: it catches up without a reload.
      await other.context.setOffline(false);
      await expect(other.page.getByRole('button', { name: 'Check Eggs' })).toBeVisible({ timeout: 15_000 });
      await expect(other.page.getByRole('button', { name: 'Uncheck Butter' })).toBeVisible();
    } finally {
      await other.context.close();
    }
  });

  test('catches up when the app comes back to the front', async ({ page, api }) => {
    await page.addInitScript(deadStreamSupport);
    await api.addItem({ name: 'Butter', category: 'Dairy & Eggs' });
    await page.goto('/');
    await expect(page.getByRole('button', { name: 'Check Butter' })).toBeVisible();

    // The app goes to the background; iOS suspends it and its stream dies.
    await page.evaluate(() => {
      Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
      document.dispatchEvent(new Event('visibilitychange'));
      window.__killStreams();
    });

    // Another phone adds an item while this one is away.
    await api.addItem({ name: 'Bread' });
    await page.waitForTimeout(6_000);
    await expect(page.getByRole('button', { name: 'Check Bread' })).toHaveCount(0);

    await page.evaluate(() => {
      Object.defineProperty(document, 'hidden', { configurable: true, get: () => false });
      document.dispatchEvent(new Event('visibilitychange'));
    });

    await expect(page.getByRole('button', { name: 'Check Bread' })).toBeVisible();
  });

  test('keeps another phone\'s aisle change when an offline edit of the amount lands later', async ({ page, context, api }) => {
    const milk = await api.addItem({ name: 'Milk', amount: '1', category: 'Pantry' });
    await page.goto('/');
    await expect(page.getByRole('button', { name: 'Check Milk' })).toBeVisible();

    // This phone, offline, changes only the amount.
    await context.setOffline(true);
    await page.getByText('Milk', { exact: true }).click();
    await page.getByRole('textbox', { name: 'Quantity' }).fill('2');
    await page.getByRole('button', { name: 'Save' }).click();

    // Meanwhile the other phone moves the milk to Dairy.
    const dairy = await api.categoryId('Dairy & Eggs');
    await api.call('PUT', `/items/${milk.id}`, { name: 'Milk', amount: '1', category_id: dairy });

    await context.setOffline(false);

    await expect
      .poll(async () => (await api.items()).map(({ amount, category_id }) => ({ amount, category_id })), {
        timeout: 15_000,
      })
      .toEqual([{ amount: '2', category_id: dairy }]);
    await expect(categoryGroup(page, 'Dairy & Eggs').getByRole('button', { name: 'Check Milk' })).toBeVisible();
  });
});
