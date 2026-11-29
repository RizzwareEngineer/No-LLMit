import { expect, test } from '@playwright/test';
import { DEFAULT_TABLE, expectedTable, frozenSnapshot, readTable, routeToFrozenEngine } from './fixture/table';
import { FROZEN_URL } from './fixture/ports';

test('the page reopens the stream after it drops and shows the same table again without saying Offline', async ({ page }) => {
  const snapshot = await frozenSnapshot();
  const want = expectedTable(snapshot.tables[DEFAULT_TABLE]);
  let streams = 0;
  page.on('request', r => { if (r.url().endsWith('/stream')) streams++; });
  await routeToFrozenEngine(page);
  await page.goto('/');
  await expect.poll(() => readTable(page)).toEqual(want);
  expect(streams).toBe(1);
  const { dropped } = await (await fetch(`${FROZEN_URL}/__frozen/drop`)).json() as { dropped: number };
  expect(dropped).toBeGreaterThan(0);
  await expect.poll(() => streams).toBe(2);
  await expect.poll(() => readTable(page)).toEqual(want);
  await expect(page.getByText('Offline')).toHaveCount(0);
});
