// pwa-offline.spec.ts: e2e for A13 — production build (vite preview) opens and saves manually without network.
// Only runs in the pwa-prod project; distinct from the dev-server specs (ledger-flow, i18n-demo, a11y-mobile).
import { test, expect, manual, save, balance } from './helpers';
import type { Page } from '@playwright/test';

async function warmUp(page: Page): Promise<void> {
  await page.goto('/');
  await expect(page.getByTestId('capture-input')).toBeVisible();
  await page.evaluate(() => navigator.serviceWorker.ready);
  if (!(await page.evaluate(() => !!navigator.serviceWorker.controller))) {
    await page.reload();
    await expect(page.getByTestId('capture-input')).toBeVisible();
  }
  await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true);
  await expect
    .poll(
      () =>
        page.evaluate(async () => {
          for (const name of await caches.keys()) {
            const cache = await caches.open(name);
            if ((await cache.keys()).some((r) => new URL(r.url).pathname.startsWith('/assets/') && r.url.endsWith('.js'))) return true;
          }
          return false;
        }),
      { timeout: 15_000 },
    )
    .toBe(true);
}

test('A13 app opens and saves manually offline, data survives offline reload', async ({ page, context }) => {
  await warmUp(page);
  await context.setOffline(true);
  await page.reload();
  await expect(page.getByTestId('capture-input')).toBeVisible();
  await expect(page.getByTestId('offline-notice')).toContainText('Sin conexión');
  await manual(page, 'charge', '12000');
  await save(page);
  await expect(balance(page)).toHaveText(/\$\s12\.000/);
  await page.reload();
  await expect(balance(page)).toHaveText(/\$\s12\.000/);
});

test('A13 service worker ignores cross-origin requests', async ({ page }) => {
  await page.goto('/');
  const source = await page.evaluate(() => fetch('/sw.js').then((r) => r.text()));
  expect(source).toContain('url.origin !== self.location.origin');
});

test('A13 manifest is valid and icons are served', async ({ page }) => {
  await page.goto('/');
  const res = await page.request.get('/manifest.webmanifest');
  expect(res.status()).toBe(200);
  const manifest = await res.json();
  expect(manifest.name).toBeTruthy();
  expect(manifest.start_url).toBeTruthy();
  const sizes = manifest.icons.map((i: { sizes: string }) => i.sizes);
  expect(sizes).toEqual(expect.arrayContaining(['192x192', '512x512']));
  for (const icon of manifest.icons as { src: string }[]) {
    expect((await page.request.get(icon.src)).status()).toBe(200);
  }
});
