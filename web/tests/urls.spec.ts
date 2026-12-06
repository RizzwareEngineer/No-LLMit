import { expect, test, type Page } from '@playwright/test';
import { DEFAULT_TABLE, addressTrail, expectedTable, frozenSnapshot, readPnl, readTable, routeToFrozenEngine, sortedKeys, tableName } from './fixture/table';

const address = (page: Page) => { const u = new URL(page.url()); return u.pathname + u.search + u.hash; };
const overview = (page: Page) => page.getByRole('link', { name: /^Table / });
const dpad = (page: Page) => page.getByRole('group', { name: 'Neighbour tables' });
const allTables = (page: Page) => dpad(page).getByRole('button', { name: 'All tables' });
const escaped = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

test('moving between tables keeps the address at /: the arrow keys and the d-pad go to a neighbour, All tables opens every table in order, a table opened there is its own, Back and Forward land on the view they left, and a reload keeps the view while a new tab starts on the landing', async ({ page, context }) => {
  const snapshot = await frozenSnapshot();
  const keys = Object.keys(snapshot.tables);
  const at = (key: string) => expect.poll(() => readTable(page), { message: key }).toEqual(expectedTable(snapshot.tables[key]));
  const sides = async (key: string) => {
    await expect.poll(() => readPnl(page).then(p => [...p.names].sort()), { message: key }).toEqual(snapshot.tables[key].state.players.map(p => p.name).sort());
    await expect(page.locator('#phone-stats'), `${key}: the side panels are seen`).toHaveCSS('opacity', '1');
  };
  const step = (key: string, to: string) => expect(async () => { await page.keyboard.press(key); await expect.poll(() => readTable(page), { timeout: 2000 }).toEqual(expectedTable(snapshot.tables[to])); }).toPass({ timeout: 15_000 });
  const caption = (key: string) => {
    const st = snapshot.tables[key].state;
    const said = [st.players[st.currentPlayerIdx].name, st.street[0].toUpperCase() + st.street.slice(1)];
    return expect.poll(() => page.locator('.stage-zoom [data-reasoning] [data-actor]').innerText()).toMatch(new RegExp(`^(${said.map(escaped).join('|')})$`));
  };
  const seen = await addressTrail(page);
  await routeToFrozenEngine(page);
  await page.goto('/');
  await at(DEFAULT_TABLE);
  const entries = await page.evaluate(() => window.history.length);
  await step('ArrowLeft', '1-2-200bb');
  await allTables(page).click();
  await expect(overview(page)).toHaveCount(keys.length);
  await expect.poll(() => overview(page).evaluateAll(ls => ls.map(l => l.getAttribute('aria-label')))).toEqual(sortedKeys(keys).map(k => `Table ${tableName(k)}`));
  for (const key of keys) {
    const logos = page.getByRole('link', { name: `Table ${tableName(key)}` }).getByRole('img', { name: / logo$/ });
    expect((await logos.evaluateAll(ls => ls.map(l => l.getAttribute('alt')))).sort(), key).toEqual(snapshot.tables[key].state.players.map(p => `${p.name} logo`).sort());
  }
  await page.getByRole('link', { name: `Table ${tableName('25-50-200bb')}` }).click();
  await at('25-50-200bb');
  await sides('25-50-200bb');
  await step('ArrowUp', '1-2-200bb');
  await dpad(page).getByRole('button', { name: '25/50 · 200 BB' }).click();
  await at('25-50-200bb');
  await sides('25-50-200bb');
  await caption('25-50-200bb');
  await allTables(page).click();
  await expect(overview(page)).toHaveCount(keys.length);
  await page.getByRole('link', { name: `Table ${tableName('100-200-200bb')}` }).click();
  await at('100-200-200bb');
  expect(await page.evaluate(() => window.history.length)).toBeGreaterThan(entries);
  await page.goBack();
  await expect(overview(page)).toHaveCount(keys.length);
  await page.goBack();
  await at(DEFAULT_TABLE);
  await expect(allTables(page)).toBeVisible();
  await expect(overview(page)).toHaveCount(0);
  await page.goForward();
  await expect(overview(page)).toHaveCount(keys.length);
  await page.goForward();
  await at('100-200-200bb');
  expect(address(page)).toBe('/');
  expect(await seen()).toEqual(['/']);
  await page.getByRole('region', { name: 'Live table' }).getByRole('button', { name: 'Stats', exact: true }).click();
  await expect(page.locator('#stats')).toBeInViewport({ ratio: 0.5 });
  await page.reload();
  await at('100-200-200bb');
  await expect(page.locator('[data-desk-table]').first()).toBeInViewport();
  expect(await page.evaluate(() => scrollY)).toBe(0);
  expect(address(page)).toBe('/');
  expect(await seen()).toEqual(['/']);
  const fresh = await context.newPage();
  await routeToFrozenEngine(fresh);
  await fresh.goto('/');
  await expect.poll(() => readTable(fresh)).toEqual(expectedTable(snapshot.tables[DEFAULT_TABLE]));
  await expect(allTables(fresh)).toBeVisible();
});

test('old ?t= and ?tables=1 links open their view once and the address becomes /, an unknown table or an old hash falls back to the default, and an old path lands on / with the tables', async ({ page }) => {
  const snapshot = await frozenSnapshot();
  const landing = expectedTable(snapshot.tables[DEFAULT_TABLE]);
  const errors: string[] = [];
  page.on('pageerror', e => errors.push(e.message));
  await routeToFrozenEngine(page);
  await page.goto('/?tables=1');
  await expect(overview(page)).toHaveCount(Object.keys(snapshot.tables).length);
  await expect.poll(() => address(page)).toBe('/');
  await page.goto('/?t=25-50-200bb');
  await expect.poll(() => readTable(page)).toEqual(expectedTable(snapshot.tables['25-50-200bb']));
  await expect.poll(() => address(page)).toBe('/');
  for (const old of ['/?t=no-such-table', '/#stats', '/stats/kimi-k2']) {
    await page.goto(old);
    if (!old.startsWith('/#')) await expect.poll(() => address(page), { message: old }).toBe('/');
    await expect.poll(() => readTable(page), { message: old }).toEqual(landing);
    await expect(allTables(page)).toBeVisible();
    await expect(page.locator('dialog[open]'), old).toHaveCount(0);
  }
  expect(errors).toEqual([]);
});

test('/robots.txt allows every crawler and names the sitemap, /sitemap.xml lists the home page, the home page names / as canonical, and an unknown path and the deleted /a still land on /', async ({ page, request }) => {
  const robots = await request.get('/robots.txt', { maxRedirects: 0 });
  expect(robots.status()).toBe(200);
  const robotsText = await robots.text();
  expect(robotsText).toMatch(/^User-Agent: \*$/m);
  expect(robotsText).toMatch(/^Allow: \/$/m);
  expect(robotsText).toMatch(/^Sitemap: https:\/\/no-llmit\.com\/sitemap\.xml$/m);
  const sitemap = await request.get('/sitemap.xml', { maxRedirects: 0 });
  expect(sitemap.status()).toBe(200);
  expect([...(await sitemap.text()).matchAll(/<loc>([^<]*)<\/loc>/g)].map(m => m[1])).toEqual(['https://no-llmit.com/']);
  await routeToFrozenEngine(page);
  await page.goto('/');
  await expect(page.locator('link[rel="canonical"]')).toHaveAttribute('href', 'https://no-llmit.com');
  for (const gone of ['/no-such-page', '/a']) {
    await page.goto(gone);
    await expect.poll(() => address(page), gone).toBe('/');
  }
});
