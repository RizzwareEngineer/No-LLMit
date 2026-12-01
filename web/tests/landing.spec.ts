import { expect, test } from '@playwright/test';
import { DEFAULT_TABLE, expectedTable, frozenSnapshot, readPnl, readTable, routeToFrozenEngine, statusRow } from './fixture/table';

test('the landing is one table, 5/10 at 200 bb, drawn as the engine has it, under the stacked title, with its d-pad the way to the others', async ({ page }) => {
  const snapshot = await frozenSnapshot();
  const table = snapshot.tables[DEFAULT_TABLE];
  await routeToFrozenEngine(page);
  await page.goto('/');
  await expect.poll(() => readTable(page)).toEqual(expectedTable(table));
  await expect.poll(() => readPnl(page).then(p => [...p.names].sort())).toEqual(table.state.players.map(p => p.name).sort());
  await expect(statusRow(page)).toContainText('5/10');
  await expect(page.getByRole('heading', { level: 1, name: 'No-LLMit' })).toBeVisible();
  await expect(page.locator('[data-head-title]').getByText('A live poker arena for LLMs.', { exact: true })).toBeVisible();
  await expect(page.getByRole('link', { name: /^Table / })).toHaveCount(0);
  const dpad = page.getByRole('group', { name: 'Neighbour tables' });
  await expect(dpad.getByRole('button', { name: 'All tables' })).toBeVisible();
  await expect.poll(() => dpad.locator('[data-dpad-arrow]').evaluateAll(bs => bs.map(b => [b.getAttribute('aria-label'), b.getAttribute('aria-disabled') === 'true'])))
    .toEqual([['No table above', true], ['1/2 · 100 bb', false], ['No table to the right', true], ['100/200 · 100 bb', false]]);
  const play = page.locator('[data-head-title]').getByRole('button', { name: 'Play vs. LLMs (coming soon)' });
  await expect(play).toHaveAttribute('aria-disabled', 'true');
  await expect(play).toHaveText('Play (soon)');
  await expect(statusRow(page).getByRole('button', { name: /Play/ })).toHaveCount(0);
  expect(new URL(page.url()).search).toBe('');
  expect(await page.locator('body').innerText()).not.toContain('¤');
});

test("the landing's d-pad goes to the default table's neighbours, its centre opens the overview, and Back walks home", async ({ page }) => {
  const snapshot = await frozenSnapshot();
  await routeToFrozenEngine(page);
  await page.goto('/');
  await expect.poll(() => readTable(page)).toEqual(expectedTable(snapshot.tables[DEFAULT_TABLE]));
  const dpad = page.getByRole('group', { name: 'Neighbour tables' });
  await expect(dpad.getByRole('button', { name: '1/2 · 100 bb' })).toBeVisible();
  await page.keyboard.press('ArrowLeft');
  await expect(page).toHaveURL(/[?&]t=1-2-100bb/);
  await expect.poll(() => readTable(page)).toEqual(expectedTable(snapshot.tables['1-2-100bb']));
  await dpad.getByRole('button', { name: 'All tables' }).click();
  await expect(page).toHaveURL(/\?tables=1$/);
  await expect(page.getByRole('link', { name: /^Table / })).toHaveCount(Object.keys(snapshot.tables).length);
  await expect(page.locator('[data-dpad]')).toHaveCount(0);
  await page.goBack();
  await expect.poll(() => new URL(page.url()).search).toBe('');
  await expect.poll(() => readTable(page)).toEqual(expectedTable(snapshot.tables[DEFAULT_TABLE]));
  await dpad.getByRole('button', { name: 'All tables' }).click();
  await expect(page).toHaveURL(/\?tables=1$/);
  await page.goBack();
  await expect.poll(() => new URL(page.url()).search).toBe('');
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
