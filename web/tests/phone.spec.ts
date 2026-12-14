import { devices, expect, test } from '@playwright/test';
import { DEFAULT_TABLE, chips, expectedTable, finishedHand, frozenSnapshot, readTable, routeToFrozenEngine } from './fixture/table';

const { defaultBrowserType, ...iPhone } = devices['iPhone 13'];
test.use({ ...iPhone, browserName: defaultBrowserType === 'webkit' ? 'chromium' : defaultBrowserType });

test('the phone layout shows the same engine state of the default table, and a seat that wins shows its win after a plus in the win colour', async ({ page }) => {
  const snapshot = await frozenSnapshot();
  const client = await routeToFrozenEngine(page);
  await page.goto('/');
  await expect.poll(() => readTable(page)).toEqual(expectedTable(snapshot.tables[DEFAULT_TABLE]));
  const done = finishedHand(snapshot.tables[DEFAULT_TABLE].state);
  await client.push({ seq: 500000, table: DEFAULT_TABLE, type: 'game_state', payload: done });
  const won = page.locator('section[data-screen]').first().locator(`[data-seat="${done.winners![0].playerIdx}"] [data-label]`);
  await expect(won).toHaveText(`+${chips(done.winners![0].amount)}`);
  await expect(won).toHaveCSS('color', 'rgb(15, 123, 108)');
});
