// a11y-mobile.spec.ts: e2e for accessibility smoke, console cleanliness, 360px overflow and screenshots.
// Distinct from ledger-flow.spec.ts (A1-A6) and i18n-demo.spec.ts (A7/A11); screenshots go to e2e/screenshots/.
import type { Page } from '@playwright/test';
import { test, expect, open, propose, save, a1Flow, noHorizontalScroll, ROSA } from './helpers';

async function tabTo(page: Page, testId: string): Promise<void> {
  for (let i = 0; i < 30; i += 1) {
    const hit = await page.evaluate((id) => document.activeElement?.getAttribute('data-testid') === id, testId);
    if (hit) return;
    await page.keyboard.press('Tab');
  }
  throw new Error(`could not reach ${testId} with Tab`);
}

test('every input has an accessible name', async ({ page }) => {
  await open(page);
  await expect(page.getByLabel('Escribe lo que pasó…')).toBeVisible();
  await page.getByTestId('manual-btn').click();
  await expect(page.getByLabel('Cliente', { exact: true })).toBeVisible();
  await page.getByTestId('new-customer-details').locator('summary').click();
  await expect(page.getByLabel('Nuevo cliente')).toBeVisible();
  await expect(page.getByLabel('Monto (COP)')).toBeVisible();
  await page.locator('details').filter({ has: page.locator('#draft-note') }).locator('summary').click();
  await expect(page.getByLabel('Nota (opcional)')).toBeVisible();
  await expect(page.getByRole('radio', { name: 'Fiado' })).toBeVisible();
  await expect(page.getByRole('radio', { name: 'Abono' })).toBeVisible();
  const unnamed = await page.evaluate(
    () =>
      [...document.querySelectorAll('input, select, textarea')].filter((el) => {
        const e = el as HTMLInputElement;
        return !(e.labels && e.labels.length > 0) && !e.getAttribute('aria-label') && !e.getAttribute('aria-labelledby');
      }).length,
  );
  expect(unnamed).toBe(0);
});

test('keyboard-only flow saves a manual charge', async ({ page }) => {
  await open(page);
  await page.getByTestId('capture-input').focus();
  await tabTo(page, 'manual-btn');
  await page.keyboard.press('Enter');
  await tabTo(page, 'draft-kind-charge');
  await page.keyboard.press('Space');
  await tabTo(page, 'draft-customer');
  await page.keyboard.type('Rosa');
  await tabTo(page, 'draft-amount');
  await page.keyboard.type('4000');
  await tabTo(page, 'save-btn');
  await page.keyboard.press('Enter');
  await expect(page.getByTestId(`balance-${ROSA}`)).toHaveText(/\$\s4\.000/);
});

test('confirm dialog closes on Escape', async ({ page }) => {
  await open(page);
  await a1Flow(page);
  await page.getByTestId(`customer-row-${ROSA}`).click();
  await page.getByTestId('reverse-btn').click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.getByTestId('history-item')).toHaveCount(2);
  await page.getByTestId('more-btn').click();
  await page.getByTestId('reset-demo').click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
});

test('no console or page errors during the main flow', async ({ page, consoleErrors }) => {
  await open(page);
  await a1Flow(page);
  await page.getByTestId(`customer-row-${ROSA}`).click();
  await page.getByTestId('reverse-btn').click();
  await page.getByTestId('confirm-ok').click();
  await page.getByTestId('lang-toggle').click();
  await page.reload();
  await expect(page.getByTestId('capture-input')).toBeVisible();
  expect(consoleErrors).toEqual([]);
});

test('no console errors without ?ai=fake', async ({ page, consoleErrors }) => {
  await open(page, false);
  await page.getByTestId('capture-input').fill('Fíele mil a Rosa');
  await page.getByTestId('propose-btn').click();
  await expect(page.getByTestId('origin-badge')).toBeVisible();
  expect(consoleErrors).toEqual([]);
});

test('no horizontal scroll on main screens', async ({ page }) => {
  await open(page);
  expect(await noHorizontalScroll(page)).toBe(true);
  await propose(page, 'Fíele doce mil a doña Rosa');
  expect(await noHorizontalScroll(page)).toBe(true);
  await save(page);
  await page.getByTestId(`customer-row-${ROSA}`).click();
  expect(await noHorizontalScroll(page)).toBe(true);
  await page.getByTestId('reverse-btn').click();
  expect(await noHorizontalScroll(page)).toBe(true);
  await page.getByTestId('confirm-cancel').click();
  await page.getByTestId('lang-toggle').click();
  expect(await noHorizontalScroll(page)).toBe(true);
});

test('screenshots', async ({ page }, info) => {
  const tag = info.project.name === 'desktop' ? '' : '-mobile';
  const shot = (name: string) => page.screenshot({ path: `e2e/screenshots/${name}${tag}.png`, fullPage: true });
  await open(page);
  await page.getByTestId('capture-input').fill('Fíele doce mil a doña Rosa');
  await shot('01-capture');
  await page.getByTestId('propose-btn').click();
  await expect(page.getByTestId('origin-badge')).toHaveText('Sin verificar');
  await shot('02-review-origin');
  await save(page);
  await propose(page, 'Rosa abonó cinco mil');
  await save(page);
  await page.getByTestId(`customer-row-${ROSA}`).click();
  await expect(page.getByTestId(`detail-balance-${ROSA}`)).toHaveText(/\$\s7\.000/);
  await shot('03-customer-detail-7000');
  await page.getByTestId('lang-toggle').click();
  await expect(page.getByTestId('nb-balance')).toContainText('Balance');
  await shot('04-english-view');
});
