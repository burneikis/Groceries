/**
 * Shared test setup: every test starts from an empty list with the default
 * categories, and gets an `api` helper for seeding data straight into the
 * backend (faster and more reliable than clicking through the UI for setup).
 *
 * Selectors in the tests use roles and accessible names (button labels,
 * headings, form labels) rather than CSS classes, so they keep working after
 * a visual redesign as long as the labels stay the same.
 */
import { test as base, expect } from '@playwright/test';

export const API_URL = `http://localhost:${process.env.E2E_API_PORT || 3199}`;

class Api {
  constructor(request) {
    this.request = request;
  }

  async call(method, path, data) {
    const res = await this.request.fetch(`${API_URL}/api${path}`, { method, data });
    if (!res.ok()) {
      throw new Error(`${method} ${path} failed: ${res.status()} ${await res.text()}`);
    }
    return res.status() === 204 ? null : res.json();
  }

  reset() {
    return this.call('POST', '/__e2e__/reset');
  }

  categories() {
    return this.call('GET', '/categories');
  }

  /** Category id by name, e.g. `await api.categoryId('Dairy & Eggs')`. */
  async categoryId(name) {
    const found = (await this.categories()).find((c) => c.name === name);
    if (!found) throw new Error(`No category called ${name}`);
    return found.id;
  }

  items() {
    return this.call('GET', '/items');
  }

  /** Add an item; `category` is a category name. */
  async addItem({ name, amount, category }) {
    const category_id = category ? await this.categoryId(category) : undefined;
    return this.call('POST', '/items', { name, amount, category_id });
  }

  checkItem(id, checked = true) {
    return this.call('PATCH', `/items/${id}/check`, { checked });
  }

  recipes() {
    return this.call('GET', '/recipes');
  }

  /**
   * Create a recipe. Ingredients are `{ name, amount?, category? }`.
   */
  async addRecipe({ name, regular = false, ingredients = [] }) {
    const resolved = [];
    for (const [position, ing] of ingredients.entries()) {
      resolved.push({
        name: ing.name,
        amount: ing.amount ?? null,
        category_id: ing.category ? await this.categoryId(ing.category) : null,
        position,
      });
    }
    return this.call('POST', '/recipes', { name, is_regular: regular, ingredients: resolved });
  }

  recurring() {
    return this.call('GET', '/recurring');
  }

  async addRecurring({ name, amount, category }) {
    const category_id = category ? await this.categoryId(category) : null;
    return this.call('POST', '/recurring', { name, amount: amount ?? null, category_id });
  }
}

export const test = base.extend({
  api: async ({ request }, use) => {
    const api = new Api(request);
    await api.reset();
    await use(api);
  },
  // Every test resets the backend, even if it never asks for `api`.
  page: async ({ page, api }, use) => {
    void api;
    await use(page);
  },
});

export { expect };

/** Accept the next confirm() dialog the page opens. */
export function acceptNextDialog(page) {
  page.once('dialog', (dialog) => dialog.accept());
}

/** Dismiss (cancel) the next confirm() dialog the page opens. */
export function dismissNextDialog(page) {
  page.once('dialog', (dialog) => dialog.dismiss());
}

/** The block of the list that holds one category's items. */
export function categoryGroup(page, name) {
  return page.getByRole('group', { name, exact: true });
}

/**
 * Item names in a list group, in the order shown, read from the check
 * buttons ("Check Milk" / "Uncheck Milk").
 */
export async function itemOrder(scope) {
  const labels = await scope
    .getByRole('button', { name: /^(Check|Uncheck) / })
    .evaluateAll((buttons) => buttons.map((b) => b.getAttribute('aria-label')));
  return labels.map((label) => label.replace(/^(Check|Uncheck) /, ''));
}

/** Bottom navigation link, e.g. `nav(page, 'Recipes')`. */
export function nav(page, name) {
  return page.getByRole('navigation').getByRole('link', { name, exact: true });
}

/**
 * Drag one handle down onto another with the mouse, in small steps so the
 * drag library sees a real drag.
 */
export async function dragOnto(page, handle, target) {
  const from = await handle.boundingBox();
  const to = await target.boundingBox();
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2 + 10, { steps: 5 });
  await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2 + 4, { steps: 15 });
  await page.mouse.up();
}

/** The connection status at the top of the list ("Offline, ..." or "Syncing"). */
export function syncStatus(page) {
  return page.getByText(/^(Offline(, \d+ changes? waiting)?|Syncing)$/);
}

/**
 * Record where rows are drawn on every animation frame while `action` runs
 * and for `settleMs` after it. Returns, for each name, the row's top edge
 * frame by frame, and whether it stayed the same element throughout.
 */
export async function recordRows(page, names, action, settleMs = 1_200) {
  await page.evaluate((watched) => {
    // The tick button sits directly inside its row.
    const find = (name) =>
      document.querySelector(`button[aria-label="Check ${name}"], button[aria-label="Uncheck ${name}"]`)
        ?.parentElement;
    const rows = Object.fromEntries(watched.map((n) => [n, { first: find(n), tops: [], sameRow: true }]));
    const recording = { rows, on: true };
    window.__recording = recording;
    const frame = () => {
      if (!recording.on) return;
      for (const name of watched) {
        const row = find(name);
        if (row !== rows[name].first) rows[name].sameRow = false;
        rows[name].tops.push(row ? row.getBoundingClientRect().top : null);
      }
      requestAnimationFrame(frame);
    };
    frame();
  }, names);
  await action();
  await page.waitForTimeout(settleMs);
  return page.evaluate(() => {
    const { rows } = window.__recording;
    window.__recording.on = false;
    return Object.fromEntries(
      Object.entries(rows).map(([name, { tops, sameRow }]) => [name, { tops, sameRow }])
    );
  });
}

/** How many frames showed the row part-way between its first and last place. */
export function framesInBetween({ tops }) {
  const [from, to] = [tops[0], tops.at(-1)];
  return tops.filter((t) => t > Math.min(from, to) + 1 && t < Math.max(from, to) - 1).length;
}
