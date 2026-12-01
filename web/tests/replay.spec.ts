import { expect, test, type Page } from '@playwright/test';
import { routeToFrozenEngine } from './fixture/table';
import { FROZEN_URL } from './fixture/ports';

const raceClock = (page: Page) => page.locator('#race-panel [data-race-clock]');
const TODAY_ONLY = [3, 6, 8, 9, 10, 11, 12, 13];
const todayFigures = (page: Page) => page.locator('#stats-card table tbody tr').evaluateAll((rows, cols) => rows.map(r => [...r.children].map(c => (c.textContent ?? '').trim())).filter(r => r[1] && r[1] !== '—').flatMap(r => cols.map(i => r[i])), TODAY_ONLY);
const settled = (page: Page) => page.locator('.stats-room[data-glide]').count().then(n => n === 0);
const raceHand = (page: Page) => raceClock(page).locator('b').textContent().then(t => Number((t ?? '').replace(/,/g, '')));

test('the Trends replay plays forward with the clock, Skip returns to all time, and Replay plays it again from the start', async ({ page, request }) => {
  test.slow();
  const timeline = await (await request.get(`${FROZEN_URL}/api/stats/timeline`)).json() as { hands: number };
  await routeToFrozenEngine(page);
  await page.clock.install();
  await page.goto('/');
  await page.getByRole('button', { name: 'Stats', exact: true }).click();
  await expect.poll(async () => { await page.clock.runFor(200); return raceClock(page).evaluateAll(els => els[0]?.textContent ?? ''); }).toContain(` of ${timeline.hands.toLocaleString('en-US')}`);
  const early = await raceHand(page);
  await page.clock.runFor(2000);
  const later = await raceHand(page);
  expect(later).toBeGreaterThan(early);
  await expect.poll(async () => { await page.clock.runFor(100); return (await todayFigures(page)).length; }).toBeGreaterThan(0);
  expect((await todayFigures(page)).filter(f => f !== '—')).toEqual([]);
  await expect(page.locator('[data-scope]').first()).not.toHaveAttribute('data-scope', 'all time');
  await expect(page.getByRole('button', { name: 'Replay', exact: true })).toHaveCount(0);
  await expect(page.getByRole('group', { name: /^bb\/100 over hands played/ }).first()).toBeAttached();
  await page.locator('#race-panel').click();
  await expect.poll(async () => { await page.clock.runFor(100); return settled(page); }).toBe(true);
  expect(await raceHand(page)).toBeGreaterThanOrEqual(later);
  await page.getByRole('button', { name: 'Skip', exact: true }).click();
  await expect.poll(async () => { await page.clock.runFor(100); return raceClock(page).count(); }).toBe(0);
  await expect(page.locator('[data-scope]').first()).toHaveAttribute('data-scope', 'all time');
  await expect.poll(async () => (await todayFigures(page)).some(f => f !== '—')).toBe(true);
  await page.getByRole('button', { name: 'Replay', exact: true }).click();
  await expect.poll(async () => { await page.clock.runFor(100); return raceClock(page).isVisible(); }).toBe(true);
  expect(await raceHand(page)).toBeLessThan(later);
});
