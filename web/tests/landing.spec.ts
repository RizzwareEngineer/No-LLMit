import { expect, test } from '@playwright/test';
import { DEFAULT_TABLE, expectedTable, frozenSnapshot, readTable, useFrozenEngine } from './fixture/table';

test('the landing page shows the engine state of the default table', async ({ page }) => {
  const snapshot = await frozenSnapshot();
  const want = expectedTable(snapshot.tables[DEFAULT_TABLE]);
  await useFrozenEngine(page);
  await page.goto('/');
  await expect.poll(() => readTable(page)).toEqual(want);
});
