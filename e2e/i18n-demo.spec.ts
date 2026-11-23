// i18n-demo.spec.ts: e2e for A7 (Spanish/English) and A11 (demo banner, private book separation, reset).
// Distinct from ledger-flow.spec.ts (A1-A6) and a11y-mobile.spec.ts (accessibility, mobile, screenshots).
import { test, expect, open, propose, save, balance, ROSA } from './helpers';

test('A7 English UI and English phrases reach $ 7.000', async ({ page }) => {
  await open(page);
  await page.getByTestId('lang-toggle').click();
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  await expect(page.getByTestId('voice-talk')).toHaveAttribute('aria-label', 'Press and hold to talk');
  await page.getByTestId('capture-input').fill('Lend twelve thousand to Rosa');
  await expect(page.getByTestId('propose-btn')).toHaveText('Propose');
  await page.getByTestId('capture-input').fill('');
  await expect(page.getByTestId('manual-btn')).toHaveAccessibleName('Manual entry');
  await expect(page.getByTestId('manual-btn')).toHaveText('By hand');
  await expect(page.getByLabel('Type what happened…')).toBeVisible();
  await propose(page, 'Lend twelve thousand to Rosa');
  await expect(page.getByTestId('draft-kind-charge')).toBeChecked();
  await expect(page.getByTestId('draft-amount')).toHaveValue('12000');
  await expect(page.getByRole('heading', { name: 'Review before saving' })).toBeVisible();
  await expect(page.getByTestId('origin-badge')).toHaveText('Unverified');
  await save(page);
  await propose(page, 'Rosa paid five thousand');
  await expect(page.getByTestId('draft-kind-payment')).toBeChecked();
  await save(page);
  await expect(balance(page)).toHaveText(/\$\s7\.000/);
  await expect(page.getByTestId('save-status')).toContainText('Payment saved');
  await page.getByTestId('lang-toggle').click();
  await page.getByTestId('capture-input').fill('Fíele mil a Rosa');
  await expect(page.getByTestId('propose-btn')).toHaveText('Proponer');
});

test('A7b English validation message when the amount is missing', async ({ page }) => {
  await open(page);
  await page.getByTestId('lang-toggle').click();
  await propose(page, 'Rosa paid five thousand');
  await page.getByTestId('draft-amount').fill('');
  await expect(page.getByTestId('save-btn')).toBeDisabled();
  await expect(page.getByTestId('missing-hint')).toContainText('Missing:');
});

test('A11 demo banner, private book separation and reset', async ({ page }) => {
  await open(page);
  await expect(page.getByTestId('demo-banner')).toContainText('Datos ficticios');
  await expect(page.getByTestId('customer-row-c-carlos-diaz')).toBeVisible();
  for (const id of ['c-rosa-perez', 'c-carlos-diaz', 'c-marta-ruiz']) {
    await expect(balance(page, id)).toHaveText(/\$\s0/);
  }
  await propose(page, 'Fíele doce mil a doña Rosa');
  await save(page);
  await expect(balance(page)).toHaveText(/\$\s12\.000/);

  await page.getByTestId('book-private').click();
  await expect(page.getByTestId('demo-banner')).toHaveCount(0);
  await expect(page.getByTestId(`customer-row-${ROSA}`)).toHaveCount(0);
  await expect(page.getByText('Aún no hay clientes')).toBeVisible();

  await page.getByTestId('book-demo').click();
  await expect(balance(page)).toHaveText(/\$\s12\.000/);

  await page.getByTestId('reset-demo').click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.getByTestId('confirm-cancel').click();
  await expect(balance(page)).toHaveText(/\$\s12\.000/);
  await page.getByTestId('reset-demo').click();
  await page.getByTestId('confirm-ok').click();
  await expect(balance(page)).toHaveText(/\$\s0/);
  await expect(page.getByTestId('save-status')).toContainText('Demo reiniciada');
});

test('A11b private book data stays out of the demo', async ({ page }) => {
  await open(page);
  await page.getByTestId('book-private').click();
  await page.getByTestId('manual-btn').click();
  await page.getByTestId('new-customer-input').fill('Lucía Prueba');
  await page.getByTestId('new-customer-btn').click();
  await expect(page.getByTestId('draft-customer').locator('option:checked')).toHaveText('Lucía Prueba');
  await page.getByTestId('cancel-btn').click();
  await expect(page.locator('ul.list').getByText('Lucía Prueba')).toBeVisible();
  await page.getByTestId('book-demo').click();
  await expect(page.getByText('Lucía Prueba')).toHaveCount(0);
});
