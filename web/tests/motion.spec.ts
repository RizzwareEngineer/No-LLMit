import { expect, test } from '@playwright/test';
import { handNumber, motionCount, recordMotion } from './fixture/table';

test.use({ reducedMotion: 'reduce' });

test('with reduced motion asked for, new hands come with no card or chip flights and no riffled deck', async ({ page }) => {
  await recordMotion(page);
  await page.goto('/');
  expect(await page.evaluate(() => matchMedia('(prefers-reduced-motion: reduce)').matches)).toBe(true);
  const first = await expect.poll(() => handNumber(page)).toBeGreaterThan(0).then(() => handNumber(page));
  await expect.poll(() => handNumber(page), { timeout: 25_000 }).toBeGreaterThan(first + 1);
  expect(await motionCount(page)).toBe(0);
});
