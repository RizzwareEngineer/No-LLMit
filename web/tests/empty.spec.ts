import { expect, test, type Page } from '@playwright/test';
import { EMPTY_ENGINE_URL, STATS_ENGINE_URL } from './fixture/ports';
import { engineSnapshot, engineStats, DEFAULT_TABLE, routeToEmptyEngine, routeToStatsEngine } from './fixture/table';

const NO_HANDS = 'No hands played yet.';
const dialog = (page: Page) => page.locator('dialog[open]');
const trends = (page: Page) => page.locator('#race-panel');
const seatedAt = async (engine: string) => (await engineSnapshot(engine)).tables[DEFAULT_TABLE].state.players.map(p => p.name);
const openTrends = async (page: Page) => {
  await trends(page).click({ position: { x: 30, y: 20 } });
  await expect(page.locator('.stats-room[data-glide]')).toHaveCount(0);
  await expect(trends(page)).toBeFocused();
};
const showStats = async (page: Page) => {
  await page.getByRole('button', { name: 'Stats', exact: true }).click();
  await expect.poll(() => page.locator('#stats').evaluate(e => Math.abs(e.getBoundingClientRect().top))).toBeLessThan(1);
};
const openFromMatchups = async (page: Page, name: string) => {
  await page.locator('#pairwise-panel').click({ position: { x: 30, y: 20 } });
  await expect(page.locator('.stats-room[data-glide]')).toHaveCount(0);
  await page.locator(`#pairwise-panel [data-row-name][data-model="${name}"]`).click();
};
const names = async (page: Page, name: string) => {
  await expect(dialog(page).getByRole('heading', { level: 2 })).toHaveText(name);
  await expect(dialog(page).getByRole('img', { name: `${name} logo` })).toBeVisible();
};

test('before the first hand, Trends says that no hand has been played, small and opened, and the panel of a seated model names it and says the same', async ({ page }) => {
  expect((await engineStats(EMPTY_ENGINE_URL)).models).toEqual([]);
  const [name] = await seatedAt(EMPTY_ENGINE_URL);
  await routeToEmptyEngine(page);
  await page.goto('/');
  await showStats(page);
  await expect(trends(page).getByText(NO_HANDS)).toBeVisible();
  await openTrends(page);
  await expect(trends(page).getByText(NO_HANDS)).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.locator('.stats-room[data-glide]')).toHaveCount(0);
  await openFromMatchups(page, name);
  await names(page, name);
  await expect(dialog(page)).toContainText(NO_HANDS);
});

test('with hands played, a click on a seated model without a hand names that model', async ({ page }) => {
  const played = (await engineStats(STATS_ENGINE_URL)).models.map(m => m.name);
  const name = (await seatedAt(STATS_ENGINE_URL)).find(n => !played.includes(n))!;
  await routeToStatsEngine(page);
  await page.goto('/');
  await showStats(page);
  await openFromMatchups(page, name);
  await names(page, name);
  await expect(dialog(page)).toContainText(NO_HANDS);
});

test('with hands played, filters that leave no model say so', async ({ page }) => {
  await routeToStatsEngine(page);
  await page.goto('/');
  await showStats(page);
  await expect(page.locator('#race-panel [data-pill]').first()).toBeVisible({ timeout: 20_000 });
  await openTrends(page);
  await trends(page).getByRole('button', { name: 'Proprietary', exact: true }).click();
  await trends(page).getByRole('button', { name: 'Meta', exact: true }).click();
  await expect(trends(page).getByText('No model matches these filters.')).toBeVisible();
  await expect(trends(page).getByText(NO_HANDS)).toHaveCount(0);
});
