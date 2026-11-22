// helpers.ts: shared e2e fixtures and UI actions (console-error collection, propose/save/manual flows).
// Not a spec: it only exports helpers used by the *.spec.ts files in this folder.
import { test as base, expect, type Page } from '@playwright/test';

export const ROSA = 'c-rosa-perez';
export { expect };

export const test = base.extend<{ consoleErrors: string[] }>({
  consoleErrors: [
    async ({ page }, use) => {
      const errors: string[] = [];
      page.on('console', (m) => {
        if (m.type() === 'error') errors.push(`console: ${m.text()}`);
      });
      page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
      await use(errors);
    },
    { auto: true },
  ],
});

export async function open(page: Page, fake = true): Promise<void> {
  await page.goto(fake ? '/?ai=fake' : '/');
  await expect(page.getByTestId('capture-input')).toBeVisible();
  await expect(page.getByTestId('demo-banner')).toBeVisible();
}

export async function propose(page: Page, phrase: string): Promise<void> {
  if (!(await page.getByTestId('capture-input').isVisible())) await page.getByTestId('capture-shell').locator('summary').click();
  await page.getByTestId('capture-input').fill(phrase);
  await page.getByTestId('propose-btn').click();
  await expect(page.getByTestId('origin-badge')).toBeVisible();
}

export async function save(page: Page): Promise<void> {
  await page.getByTestId('save-btn').click();
  await expect(page.getByTestId('save-btn')).toHaveCount(0);
}

export async function manual(page: Page, kind: 'charge' | 'payment', amount: string, customer = ROSA): Promise<void> {
  if (!(await page.getByTestId('manual-btn').isVisible())) await page.getByTestId('capture-shell').locator('summary').click();
  await page.getByTestId('manual-btn').click();
  await page.getByTestId(`draft-kind-${kind}`).check();
  await page.getByTestId('draft-customer').selectOption(customer);
  await page.getByTestId('draft-amount').fill(amount);
}

export async function a1Flow(page: Page): Promise<void> {
  await propose(page, 'Fíele doce mil a doña Rosa');
  await save(page);
  await propose(page, 'Rosa abonó cinco mil');
  await save(page);
}

export const balance = (page: Page, id = ROSA) => page.getByTestId(`balance-${id}`);

export async function noHorizontalScroll(page: Page): Promise<boolean> {
  return page.evaluate(() => document.scrollingElement!.scrollWidth <= window.innerWidth);
}
