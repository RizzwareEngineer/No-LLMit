import { expect, test } from '@playwright/test';
import { DEFAULT_TABLE, expectedTable, frozenSnapshot, readPnl, readTable, routeToFrozenEngine, statusRow } from './fixture/table';

test('the landing is one table, 5/10 at 200 bb, drawn as the engine has it, with All tables its way to the others', async ({ page }) => {
  const snapshot = await frozenSnapshot();
  const table = snapshot.tables[DEFAULT_TABLE];
  await routeToFrozenEngine(page);
  await page.goto('/');
  await expect.poll(() => readTable(page)).toEqual(expectedTable(table));
  await expect.poll(() => readPnl(page).then(p => [...p.names].sort())).toEqual(table.state.players.map(p => p.name).sort());
  await expect(statusRow(page)).toContainText('5/10');
  await expect(page.getByRole('button', { name: 'All tables' })).toBeVisible();
  await expect(page.getByRole('link', { name: /^Table / })).toHaveCount(0);
  await expect(page.getByRole('group', { name: 'Neighbour tables' })).toHaveCount(0);
  expect(new URL(page.url()).search).toBe('');
  expect(await page.locator('body').innerText()).not.toContain('¤');
});

test('without a 5/10 table at 200 bb the landing is the engine\'s first table, and with one table there is no All tables', async ({ page }) => {
  const snapshot = await frozenSnapshot();
  const client = await routeToFrozenEngine(page);
  await client.only(['1-2-100bb', '25-50-500bb', '100-200-100bb']);
  await page.goto('/');
  await expect.poll(() => readTable(page)).toEqual(expectedTable(snapshot.tables['1-2-100bb']));
  await expect(page.getByRole('button', { name: 'All tables' })).toBeVisible();
  await client.only([DEFAULT_TABLE]);
  await page.reload();
  await expect.poll(() => readTable(page)).toEqual(expectedTable(snapshot.tables[DEFAULT_TABLE]));
  await expect(page.getByRole('button', { name: 'All tables' })).toHaveCount(0);
  await expect(page.getByRole('group', { name: 'Neighbour tables' })).toHaveCount(0);
});
