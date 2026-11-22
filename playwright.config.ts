// playwright.config.ts: Playwright setup — dev server on 5180 for desktop and 360px mobile projects, plus a
// production build served by vite preview on 4180 for the pwa-prod project (service worker only exists there).
import { defineConfig, devices } from '@playwright/test';

// Process env wins over .env in Vite: e2e never reaches the real Firebase project.
const noFirebase = { VITE_FIREBASE_API_KEY: '', VITE_FIREBASE_PROJECT_ID: '', VITE_FIREBASE_APP_ID: '' };

export default defineConfig({
  testDir: './e2e',
  outputDir: './test-results',
  timeout: 30_000,
  expect: { timeout: 5_000 },
  fullyParallel: true,
  retries: 0,
  reporter: [['list']],
  use: {
    baseURL: 'http://localhost:5180',
    trace: 'retain-on-failure',
  },
  webServer: [
    {
      command: 'npm run dev -- --port 5180 --strictPort',
      url: 'http://localhost:5180',
      reuseExistingServer: false,
      timeout: 60_000,
      env: noFirebase,
    },
    {
      command: 'npm run build && npx vite preview --port 4180 --strictPort',
      url: 'http://localhost:4180',
      reuseExistingServer: false,
      timeout: 180_000,
      env: noFirebase,
    },
  ],
  projects: [
    {
      name: 'desktop',
      testIgnore: /pwa-offline\.spec\.ts/,
      use: { ...devices['Desktop Chrome'], viewport: { width: 1280, height: 800 } },
    },
    {
      name: 'mobile-360',
      testIgnore: /pwa-offline\.spec\.ts/,
      use: { ...devices['Desktop Chrome'], viewport: { width: 360, height: 740 } },
    },
    {
      name: 'pwa-prod',
      testMatch: /pwa-offline\.spec\.ts/,
      use: { ...devices['Desktop Chrome'], viewport: { width: 1280, height: 800 }, baseURL: 'http://localhost:4180' },
    },
  ],
});
