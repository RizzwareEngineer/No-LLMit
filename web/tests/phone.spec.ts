import { devices, expect, test } from '@playwright/test';
import { frameOf } from './fixture/rows';
import { DEFAULT_TABLE, chips, expectedTable, finishedHand, frozenSnapshot, openAbout, readTable, routeToFrozenEngine } from './fixture/table';

const { defaultBrowserType, ...iPhone } = devices['iPhone 13'];
test.use({ ...iPhone, browserName: defaultBrowserType === 'webkit' ? 'chromium' : defaultBrowserType });

test('the phone layout shows the same engine state of the default table, and a seat that wins shows its win after a plus in the win colour', async ({ page }) => {
  const snapshot = await frozenSnapshot();
  const client = await routeToFrozenEngine(page);
  await page.goto('/');
  await expect.poll(() => readTable(page)).toEqual(expectedTable(snapshot.tables[DEFAULT_TABLE]));
  const done = finishedHand(snapshot.tables[DEFAULT_TABLE].state, snapshot.now);
  await client.push(frameOf({ [DEFAULT_TABLE]: { ...snapshot.tables[DEFAULT_TABLE], state: done } }, snapshot.now));
  const won = page.locator('section[data-screen]').first().locator(`[data-seat="${done.winners![0].playerIdx}"] [data-label]`);
  await expect(won).toHaveText(`+${chips(done.winners![0].amount)}`);
  await expect(won).toHaveCSS('color', 'rgb(15, 123, 108)');
});

test('on a phone, closing the row panel gives the focus back to the button under the rows', async ({ page }) => {
  await routeToFrozenEngine(page);
  await openAbout(page);
  const about = page.locator('article[data-about]').filter({ visible: true });
  await about.locator('[data-step="3"]').click();
  const opener = about.locator('[data-more-link]');
  await opener.click();
  await expect(about.locator('[data-detail="3"]')).toBeVisible();
  await about.getByRole('button', { name: 'Close one row of the dataset' }).click();
  await expect(about.locator('[data-detail]')).toHaveCount(0);
  await expect(opener).toBeFocused();
});
