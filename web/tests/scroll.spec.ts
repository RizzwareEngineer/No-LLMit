import { expect, test, type Page } from '@playwright/test';
import { routeToStatsEngine } from './fixture/table';

const current = (page: Page) => page.locator('[data-desk-bar] [aria-current="page"]');
const settled = (page: Page) => expect(page.locator('.stats-room[data-glide]')).toHaveCount(0);

async function onStats(page: Page) {
  await routeToStatsEngine(page);
  await page.goto('/');
  await page.getByRole('region', { name: 'Live table' }).getByRole('button', { name: 'Stats', exact: true }).click();
  await expect(current(page)).toHaveAttribute('data-bar-item', 'stats');
  await expect(page.locator('#race-panel svg').first()).toBeVisible();
  await settled(page);
}

async function wheelOver(page: Page, selector: string) {
  const box = (await page.locator(selector).first().boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.wheel(0, 100);
}

test('a wheel scroll over the Trends chart on the Stats screen goes on to About', async ({ page }) => {
  await onStats(page);
  await wheelOver(page, '#race-panel svg');
  await expect(current(page)).toHaveAttribute('data-bar-item', 'about');
  await expect(page.locator('article[data-about]')).toBeVisible();
});

test('a wheel scroll over a tile on the Stats screen goes on to About', async ({ page }) => {
  await onStats(page);
  await wheelOver(page, '#stats-panel');
  await expect(current(page)).toHaveAttribute('data-bar-item', 'about');
});

for (const [title, tile, card] of [['Trends', '#race-panel', '#race-panel'], ['Profiles', '#stats-panel', '#stats-card'], ['Matchups', '#pairwise-panel', '#pairwise-card']]) {
  test(`a wheel scroll over the opened ${title} card closes it and goes on to About`, async ({ page }) => {
    await onStats(page);
    await page.locator(tile).click();
    await settled(page);
    await expect(page.locator(card)).toBeFocused();
    await wheelOver(page, card);
    await expect(current(page)).toHaveAttribute('data-bar-item', 'about');
    await expect(page.locator('article[data-about]')).toBeVisible();
  });
}

test('a wheel scroll up from About comes back to the Stats screen', async ({ page }) => {
  await onStats(page);
  await wheelOver(page, '#stats-panel');
  await expect(current(page)).toHaveAttribute('data-bar-item', 'about');
  await page.mouse.wheel(0, -100);
  await expect(current(page)).toHaveAttribute('data-bar-item', 'stats');
});
