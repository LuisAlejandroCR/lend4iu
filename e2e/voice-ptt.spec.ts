// voice-ptt.spec.ts: e2e for the push-to-talk button layout — tap target, accessible name, same row as the AI status pill.
// Distinct from a11y-mobile.spec.ts (general a11y and the numbered screenshots 01-04); writes 05-talk-button screenshots.
import { test, expect, open, noHorizontalScroll } from './helpers';

test('talk button is a large labelled target on the same row as the AI status', async ({ page }, info) => {
  const tag = info.project.name === 'desktop' ? '' : '-mobile';
  await open(page);
  const talk = page.getByTestId('voice-talk');
  await expect(talk).toBeVisible();
  await expect(talk).toHaveAttribute('aria-label', /.+/);
  await expect(talk).toHaveAttribute('aria-pressed', 'false');
  await expect(talk).toHaveText('Hablar');
  const talkBox = (await talk.boundingBox())!;
  expect(talkBox.height).toBeGreaterThanOrEqual(56);
  expect(talkBox.width).toBeGreaterThanOrEqual(56);
  const pillBox = (await page.getByTestId('ai-status').boundingBox())!;
  expect(talkBox.y).toBeLessThan(pillBox.y + pillBox.height);
  expect(pillBox.y).toBeLessThan(talkBox.y + talkBox.height);
  expect(await noHorizontalScroll(page)).toBe(true);
  await page.screenshot({ path: `e2e/screenshots/05-talk-button${tag}.png`, fullPage: true });
});
