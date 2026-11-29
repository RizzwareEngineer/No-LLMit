import { expect, test } from '@playwright/test';
import { DEFAULT_TABLE, expectedTable, frozenSnapshot, readTable, routeToFrozenEngine } from './fixture/table';

test('the URL names a table or the overview, a stale or old link lands on a table, and Stats, About and the model drawer never name a screen', async ({ page }) => {
  const snapshot = await frozenSnapshot();
  const landing = expectedTable(snapshot.tables[DEFAULT_TABLE]);
  await routeToFrozenEngine(page);
  await page.goto('/?tables=1');
  await expect(page.getByRole('link', { name: /^Table / })).toHaveCount(Object.keys(snapshot.tables).length);
  await page.goto('/?t=25-50-500bb');
  await expect.poll(() => readTable(page)).toEqual(expectedTable(snapshot.tables['25-50-500bb']));
  await page.goto('/?tables=1&t=no-such-table');
  await expect.poll(() => new URL(page.url()).search).toBe('?tables=1');
  await expect(page.getByRole('link', { name: /^Table / })).toHaveCount(Object.keys(snapshot.tables).length);
  for (const old of ['/?t=no-such-table', '/?stacks=1', '/?about=a', '/?replay=a&bar=foot', '/#race']) {
    await page.goto(old);
    await expect.poll(() => readTable(page), { message: old }).toEqual(landing);
    await expect(page.getByRole('button', { name: 'All tables' })).toBeVisible();
  }
  await page.goto('/');
  await expect.poll(() => readTable(page)).toEqual(landing);
  await page.getByRole('button', { name: 'Stats', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Trends' }).first()).toBeInViewport();
  expect(new URL(page.url()).hash).toBe('');
  await page.locator('[data-about-pill]').first().click();
  await expect(page.getByRole('heading', { name: 'About No-LLMit' })).toBeInViewport();
  expect([new URL(page.url()).pathname, new URL(page.url()).hash]).toEqual(['/', '']);
  const model = await page.locator('a[href^="#model="]').first().getAttribute('href');
  await page.goto(`/${model}`);
  await expect(page.locator('dialog[open]')).toBeVisible();
  await page.goBack();
  await expect(page.locator('dialog[open]')).toHaveCount(0);
  expect(new URL(page.url()).hash).toBe('');
});
