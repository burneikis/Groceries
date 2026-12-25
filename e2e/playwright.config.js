import { defineConfig, devices } from '@playwright/test';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));

export const API_PORT = Number(process.env.E2E_API_PORT || 3199);
export const WEB_PORT = Number(process.env.E2E_WEB_PORT || 5199);
export const API_URL = `http://localhost:${API_PORT}`;

/**
 * End-to-end tests for the Groceries PWA.
 *
 * Playwright starts its own backend (with a throwaway SQLite file) and a Vite
 * dev server that proxies /api to it, so the tests never touch real data.
 * Tests share one database and reset it before each test, so they run one at
 * a time.
 */
export default defineConfig({
  testDir: './tests',
  fullyParallel: false,
  workers: 1,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  timeout: 30_000,
  expect: { timeout: 7_000 },
  use: {
    baseURL: `http://localhost:${WEB_PORT}`,
    // The service worker would cache API calls and hide what the app really does.
    serviceWorkers: 'block',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [
    {
      // The app is built for phones, so test at phone size.
      name: 'mobile-chromium',
      use: { ...devices['Pixel 7'] },
    },
  ],
  webServer: [
    {
      command: 'node support/start-backend.mjs',
      cwd: here,
      url: `${API_URL}/health`,
      reuseExistingServer: !process.env.CI,
      env: {
        PORT: String(API_PORT),
        DATABASE_PATH: join(here, '.tmp', 'e2e.db'),
        E2E_RESET: 'true',
        BACKUP_INTERVAL_HOURS: '0', // no backups of the throwaway test database
        NODE_ENV: 'test',
        // The import tests serve their recipe pages from this machine.
        RECIPE_IMPORT_ALLOW_PRIVATE: 'true',
      },
      stdout: 'ignore',
      stderr: 'pipe',
    },
    {
      // A production build, as the app ships. (The dev server's hot-reload
      // socket would reload the page during the offline tests.)
      command: `npm run build && npx vite preview --port ${WEB_PORT} --strictPort`,
      cwd: join(here, '..', 'frontend'),
      url: `http://localhost:${WEB_PORT}`,
      reuseExistingServer: !process.env.CI,
      env: { API_PROXY_TARGET: API_URL },
      stdout: 'ignore',
      stderr: 'pipe',
      timeout: 180_000,
    },
  ],
});
