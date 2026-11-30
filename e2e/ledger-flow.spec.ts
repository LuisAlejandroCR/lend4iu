// ledger-flow.spec.ts: e2e for acceptance A1-A6 plus overpayment — capture, review, save, reload, reverse.
// Distinct from i18n-demo.spec.ts (A7/A11) and a11y-mobile.spec.ts (accessibility, mobile, screenshots).
import { test, expect, open, propose, save, manual, a1Flow, balance, ROSA } from './helpers';

test('A1 fiado 12.000 then abono 5.000 gives $ 7.000', async ({ page }) => {
  await open(page);
  await propose(page, 'Fíele doce mil a doña Rosa');
  await expect(page.locator('.sheet-line')).toHaveText(/Fiado \$\s12\.000 a Rosa Pérez/);
  await page.getByTestId('edit-btn').click();
  await expect(page.getByTestId('draft-kind-charge')).toBeChecked();
  await expect(page.getByTestId('draft-customer').locator('option:checked')).toHaveText('Rosa Pérez');
  await expect(page.getByTestId('draft-amount')).toHaveValue('12000');
  await expect(page.getByTestId('origin-badge')).toHaveText('Sin verificar');
  await save(page);
  await expect(balance(page)).toHaveText(/\$\s12\.000/);
  await propose(page, 'Rosa abonó cinco mil');
  await page.getByTestId('edit-btn').click();
  await expect(page.getByTestId('draft-kind-payment')).toBeChecked();
  await expect(page.getByTestId('draft-amount')).toHaveValue('5000');
  await save(page);
  await expect(balance(page)).toHaveText(/\$\s7\.000/);
});

test('A2 data survives reload', async ({ page }) => {
  await open(page);
  await a1Flow(page);
  await page.reload();
  await expect(balance(page)).toHaveText(/\$\s7\.000/);
  await page.getByTestId(`customer-row-${ROSA}`).click();
  await expect(page.getByTestId('history-item')).toHaveCount(2);
});

test('A3 ambiguous phrases never save on their own', async ({ page }) => {
  await open(page);
  await propose(page, 'Anótale dos panelas a Rosa');
  await expect(page.getByTestId('save-btn')).toBeDisabled();
  await page.getByTestId('draft-amount').fill('2000');
  await expect(page.getByTestId('save-btn')).toBeEnabled();
  await page.getByTestId('cancel-btn').click();
  await expect(balance(page)).toHaveText(/\$\s0/);

  await propose(page, 'Rosa pagó todo');
  await expect(page.getByTestId('save-btn')).toBeDisabled();
  await expect(page.getByTestId('missing-hint')).toBeVisible();
  await page.getByTestId('cancel-btn').click();
  await expect(balance(page)).toHaveText(/\$\s0/);
  await page.getByTestId(`customer-row-${ROSA}`).click();
  await expect(page.getByTestId('history-item')).toHaveCount(0);
});

test('A4 double click on save creates exactly one movement', async ({ page }) => {
  await open(page);
  await propose(page, 'Fíele mil a Rosa');
  await page.getByTestId('save-btn').dblclick();
  await expect(balance(page)).toHaveText(/\$\s1\.000/);
  await page.getByTestId(`customer-row-${ROSA}`).click();
  await expect(page.getByTestId('history-item')).toHaveCount(1);

  await propose(page, 'Fíele mil a Rosa');
  await page.evaluate(() => {
    const btn = document.querySelector<HTMLButtonElement>('[data-testid="save-btn"]')!;
    btn.click();
    btn.click();
  });
  await expect(balance(page)).toHaveText(/\$\s2\.000/);
  await page.getByTestId(`customer-row-${ROSA}`).click();
  await expect(page.getByTestId('history-item')).toHaveCount(2);
});

test('A5a manual entry works without AI configured', async ({ page }) => {
  await open(page, false);
  await expect(page.getByTestId('ai-status')).toHaveText('IA no configurada');
  await manual(page, 'charge', '12000');
  await expect(page.getByTestId('origin-badge')).toHaveText('Manual');
  await save(page);
  await manual(page, 'payment', '5000');
  await save(page);
  await expect(balance(page)).toHaveText(/\$\s7\.000/);
});

test('A5a2 typing a phrase without AI falls back to manual', async ({ page }) => {
  await open(page, false);
  await propose(page, 'Fíele doce mil a doña Rosa');
  await expect(page.getByTestId('origin-badge')).toHaveText('Manual');
  await expect(page.getByTestId('save-status')).toContainText('IA no está configurada');
});

test('A5b manual capture still saves while offline', async ({ page, context }) => {
  await open(page);
  await context.setOffline(true);
  await manual(page, 'charge', '2000');
  await save(page);
  await expect(balance(page)).toHaveText(/\$\s2\.000/);
  await expect(page.getByTestId('ai-status')).toHaveText('Sin conexión');
  await context.setOffline(false);
});

test('A6 reversing the last payment restores $ 12.000 and keeps history', async ({ page }) => {
  await open(page);
  await a1Flow(page);
  await page.getByTestId(`customer-row-${ROSA}`).click();
  await page.getByTestId('reverse-btn').click();
  await page.getByTestId('confirm-ok').click();
  await expect(page.getByTestId(`detail-balance-${ROSA}`)).toHaveText(/\$\s12\.000/);
  const items = page.getByTestId('history-item');
  await expect(items).toHaveCount(3);
  await expect(items.locator('s')).toHaveCount(1);
  await expect(items.locator('s')).toContainText('Abono');
  await expect(page.locator('li.struck')).toHaveCount(1);
  await page.reload();
  await page.getByTestId(`customer-row-${ROSA}`).click();
  await expect(page.getByTestId('history-item')).toHaveCount(3);
  await expect(page.getByTestId(`detail-balance-${ROSA}`)).toHaveText(/\$\s12\.000/);
});

test('A6b the reversed payment cannot be reversed a second time', async ({ page }) => {
  await open(page);
  await a1Flow(page);
  await page.getByTestId(`customer-row-${ROSA}`).click();
  await page.getByTestId('reverse-btn').click();
  await page.getByTestId('confirm-ok').click();
  await expect(page.getByTestId('history-item')).toHaveCount(3);
  // The reversal and the struck payment are never offered again; only the older charge is.
  await page.getByTestId('reverse-btn').click();
  await expect(page.getByRole('dialog')).toContainText('Fiado');
  await page.getByTestId('confirm-cancel').click();
  await expect(page.getByTestId('history-item')).toHaveCount(3);
});

test('Overpayment is rejected and the balance is unchanged', async ({ page }) => {
  await open(page);
  await manual(page, 'charge', '12000');
  await save(page);
  await manual(page, 'payment', '50000');
  await page.getByTestId('save-btn').click();
  await expect(page.getByTestId('save-status')).toContainText('El abono supera la deuda');
  await expect(page.getByTestId('save-status')).toHaveClass(/error/);
  await page.getByTestId('cancel-btn').click();
  await expect(balance(page)).toHaveText(/\$\s12\.000/);
  await page.getByTestId(`customer-row-${ROSA}`).click();
  await expect(page.getByTestId('history-item')).toHaveCount(1);
});
