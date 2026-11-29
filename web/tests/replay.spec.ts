import { expect, test, type Page } from '@playwright/test';
import { useFrozenEngine } from './fixture/table';

const raceClock = (page: Page) => page.locator('#race-panel [data-race-clock]');
const raceHand = (page: Page) => raceClock(page).locator('b').textContent().then(t => Number((t ?? '').replace(/,/g, '')));

test('the Trends replay plays forward with the clock, Skip returns to all time, and Replay plays it again from the start', async ({ page }) => {
  await useFrozenEngine(page);
  await page.goto('/');
  await page.getByRole('button', { name: 'Stats', exact: true }).click();
  await expect(raceClock(page)).toBeVisible();
  await page.clock.install();
  await page.clock.runFor(100);
  const early = await raceHand(page);
  await page.clock.runFor(2000);
  const later = await raceHand(page);
  expect(later).toBeGreaterThan(early);
  await expect(page.locator('[data-scope]').first()).not.toHaveAttribute('data-scope', 'all time');
  await page.locator('#race-panel').click();
  await page.clock.runFor(1500);
  await page.getByRole('button', { name: 'Skip', exact: true }).click();
  await page.clock.runFor(500);
  await expect(raceClock(page)).toHaveCount(0);
  await expect(page.locator('[data-scope]').first()).toHaveAttribute('data-scope', 'all time');
  await page.getByRole('button', { name: 'Replay', exact: true }).click();
  await page.clock.runFor(100);
  await expect(raceClock(page)).toBeVisible();
  expect(await raceHand(page)).toBeLessThan(later);
});
