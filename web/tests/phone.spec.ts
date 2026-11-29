import { devices, expect, test } from '@playwright/test';
import { DEFAULT_TABLE, expectedTable, frozenSnapshot, readTable, routeToFrozenEngine } from './fixture/table';

const { defaultBrowserType, ...iPhone } = devices['iPhone 13'];
test.use({ ...iPhone, browserName: defaultBrowserType === 'webkit' ? 'chromium' : defaultBrowserType });

test('the phone layout shows the same engine state of the default table', async ({ page }) => {
  const snapshot = await frozenSnapshot();
  await routeToFrozenEngine(page);
  await page.goto('/');
  await expect.poll(() => readTable(page)).toEqual(expectedTable(snapshot.tables[DEFAULT_TABLE]));
});
