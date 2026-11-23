// voice-ptt.spec.ts: e2e for the chat-style composer — [+] [text] [mic], the mic swaps to a send arrow while typing.
// Distinct from a11y-mobile.spec.ts (general a11y and the numbered screenshots 01-04); writes 05-composer screenshots.
import { test, expect, open, noHorizontalScroll } from './helpers';

test('composer bar holds manual entry, the text field and a labelled mic that becomes send while typing', async ({ page }, info) => {
  const tag = info.project.name === 'desktop' ? '' : '-mobile';
  await open(page);
  const input = page.getByTestId('capture-input');
  const talk = page.getByTestId('voice-talk');
  const plus = page.getByTestId('manual-btn');
  await expect(talk).toBeVisible();
  await expect(talk).toHaveAttribute('aria-label', /.+/);
  await expect(talk).toHaveAttribute('aria-pressed', 'false');
  const talkBox = (await talk.boundingBox())!;
  const inputBox = (await input.boundingBox())!;
  const plusBox = (await plus.boundingBox())!;
  expect(talkBox.height).toBeGreaterThanOrEqual(48);
  expect(talkBox.width).toBeGreaterThanOrEqual(48);
  expect(plusBox.height).toBeGreaterThanOrEqual(48);
  for (const box of [talkBox, plusBox]) {
    expect(box.y).toBeLessThan(inputBox.y + inputBox.height);
    expect(inputBox.y).toBeLessThan(box.y + box.height);
  }
  expect(plusBox.x).toBeLessThan(inputBox.x);
  expect(talkBox.x).toBeGreaterThan(inputBox.x);
  expect(await noHorizontalScroll(page)).toBe(true);
  await page.screenshot({ path: `e2e/screenshots/05-composer${tag}.png`, fullPage: true });

  await input.fill('Fíele doce mil a doña Rosa');
  await expect(talk).toHaveCount(0);
  const send = page.getByTestId('propose-btn');
  await expect(send).toBeVisible();
  await expect(send).toHaveAttribute('aria-label', 'Proponer');
  await page.screenshot({ path: `e2e/screenshots/05-composer-typing${tag}.png`, fullPage: true });
  await input.fill('');
  await expect(talk).toBeVisible();
});
