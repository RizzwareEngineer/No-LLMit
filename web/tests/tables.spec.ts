import { expect, test } from '@playwright/test';
import { DEFAULT_TABLE, expectedTable, frozenSnapshot, motionCount, readTable, recordMotion, resetMotion, routeToFrozenEngine } from './fixture/table';

const tableLinks = ['Table 1/2, 100 bb', 'Table 5/10, 200 bb', 'Table 25/50, 500 bb', 'Table 100/200, 100 bb'];

test('All tables goes back to the overview the table was opened from, and Forward returns to that table', async ({ page }) => {
  const snapshot = await frozenSnapshot();
  const seatsOfAllTables = Object.values(snapshot.tables).reduce((n, t) => n + t.state.players.length, 0);
  await routeToFrozenEngine(page);
  await page.goto('/?tables=1');
  for (const name of tableLinks) await expect(page.getByRole('link', { name })).toBeVisible();
  await expect.poll(() => readTable(page).then(t => t.seats.length)).toBe(seatsOfAllTables);
  await page.getByRole('link', { name: 'Table 5/10, 200 bb' }).click();
  await expect(page).toHaveURL(new RegExp(`[?&]t=${DEFAULT_TABLE}`));
  await expect.poll(() => readTable(page)).toEqual(expectedTable(snapshot.tables[DEFAULT_TABLE]));
  await page.getByRole('button', { name: 'All tables' }).click();
  await expect(page).not.toHaveURL(/[?&]t=/);
  await expect.poll(() => readTable(page).then(t => t.seats.length)).toBe(seatsOfAllTables);
  await page.goForward();
  await expect(page).toHaveURL(new RegExp(`[?&]t=${DEFAULT_TABLE}`));
  await expect.poll(() => readTable(page)).toEqual(expectedTable(snapshot.tables[DEFAULT_TABLE]));
});

test('opening another table from the overview shows that table and replays no deal', async ({ page }) => {
  const snapshot = await frozenSnapshot();
  await routeToFrozenEngine(page);
  await recordMotion(page);
  await page.goto('/?tables=1');
  await expect(page.getByRole('link', { name: 'Table 25/50, 500 bb' })).toBeVisible();
  await resetMotion(page);
  await page.getByRole('link', { name: 'Table 25/50, 500 bb' }).click();
  await expect(page).toHaveURL(/[?&]t=25-50-500bb/);
  await expect.poll(() => readTable(page)).toEqual(expectedTable(snapshot.tables['25-50-500bb']));
  expect(await motionCount(page)).toBe(0);
});

test('the arrow to a neighbouring table opens that table and replays no deal', async ({ page }) => {
  const snapshot = await frozenSnapshot();
  await routeToFrozenEngine(page);
  await recordMotion(page);
  await page.goto('/?tables=1&t=25-50-500bb');
  await expect.poll(() => readTable(page)).toEqual(expectedTable(snapshot.tables['25-50-500bb']));
  await resetMotion(page);
  await page.getByRole('button', { name: 'Go to table 100/200, 100 bb' }).click();
  await expect(page).toHaveURL(/[?&]t=100-200-100bb/);
  await expect.poll(() => readTable(page)).toEqual(expectedTable(snapshot.tables['100-200-100bb']));
  expect(await motionCount(page)).toBe(0);
});
