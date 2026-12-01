import { expect, test } from '@playwright/test';
import { DEFAULT_TABLE, expectedTable, frozenSnapshot, readTable, routeToFrozenEngine, statusRow } from './fixture/table';

test('the page reopens the stream after it drops and shows the same table again without saying Offline', async ({ page }) => {
  const want = expectedTable((await frozenSnapshot()).tables[DEFAULT_TABLE]);
  let streams = 0;
  page.on('request', r => { if (r.url().endsWith('/stream')) streams++; });
  const client = await routeToFrozenEngine(page);
  await page.goto('/');
  await expect.poll(() => readTable(page)).toEqual(want);
  expect(streams).toBe(1);
  expect(await client.drop()).toBeGreaterThan(0);
  await expect.poll(() => streams).toBe(2);
  await expect.poll(() => readTable(page)).toEqual(want);
  await expect(page.getByText('Offline')).toHaveCount(0);
  await expect(page.getByText('Connecting to the game server…')).toHaveCount(0);
});

test('with the stream down the page says Offline and that it is connecting, and once it is back the table is live again', async ({ page }) => {
  const want = expectedTable((await frozenSnapshot()).tables[DEFAULT_TABLE]);
  const client = await routeToFrozenEngine(page);
  await page.clock.install();
  await page.goto('/');
  await expect.poll(() => readTable(page)).toEqual(want);
  await expect(statusRow(page)).toContainText('Live');
  await client.offline(true);
  await expect.poll(async () => { await page.clock.runFor(1000); return statusRow(page).innerText(); }).toContain('Offline');
  await expect(page.getByText('Connecting to the game server…')).toBeVisible();
  await client.offline(false);
  await expect.poll(async () => { await page.clock.runFor(1000); return statusRow(page).innerText(); }, { timeout: 20_000 }).toContain('Live');
  await expect(page.getByText('Connecting to the game server…')).toHaveCount(0);
  await expect.poll(() => readTable(page)).toEqual(want);
});
