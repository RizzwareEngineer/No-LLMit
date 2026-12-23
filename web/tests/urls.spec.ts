import { expect, test, type Page } from '@playwright/test';
import { DONATION } from '../src/lib/copy';
import { DEFAULT_TABLE, addressTrail, expectedTable, frozenSnapshot, readPnl, readTable, routeToFrozenEngine, sortedKeys, tableName } from './fixture/table';

const address = (page: Page) => { const u = new URL(page.url()); return u.pathname + u.search + u.hash; };
const overview = (page: Page) => page.getByRole('link', { name: /^Table / });
const dpad = (page: Page) => page.getByRole('group', { name: 'Neighbour tables' });
const allTables = (page: Page) => dpad(page).getByRole('button', { name: 'All tables' });
const escaped = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

test('with only 5/10 running, moving between tables keeps the address at /: the arrow keys and the d-pad never leave 5/10 for a greyed table, All tables shows every table in order with the greyed ones not openable and the donation text with its Donate button beside them, covering none, 5/10 opened there is its own, Back and Forward land on the view they left, and a reload keeps the view while a new tab starts on the landing', async ({ page, context }) => {
  const snapshot = await frozenSnapshot();
  const keys = Object.keys(snapshot.tables);
  const greyed = keys.filter(k => snapshot.tables[k].off);
  expect(keys.filter(k => !greyed.includes(k))).toEqual([DEFAULT_TABLE]);
  expect(greyed).toHaveLength(3);
  const at = (key: string) => expect.poll(() => readTable(page), { message: key }).toEqual(expectedTable(snapshot.tables[key]));
  const sides = async (key: string) => {
    await expect.poll(() => readPnl(page).then(p => [...p.names].sort()), { message: key }).toEqual(snapshot.tables[key].state.players.map(p => p.name).sort());
    await expect(page.locator('#phone-stats'), `${key}: the side panels are seen`).toHaveCSS('opacity', '1');
  };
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
  await expect(dpad(page).getByRole('button', { name: tableName('1-2-200bb').replace(', ', ' · '), exact: true })).toBeDisabled();
  await expect(dpad(page).getByRole('button', { disabled: false })).toHaveAccessibleName('All tables');
  for (const key of ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown']) await page.keyboard.press(key);
  expect(await page.evaluate(() => window.history.length), 'no arrow key went to a greyed table').toBe(entries);
  await at(DEFAULT_TABLE);
  await allTables(page).click();
  await expect(overview(page)).toHaveCount(keys.length);
  await expect.poll(() => overview(page).evaluateAll(ls => ls.map(l => l.getAttribute('aria-label')))).toEqual(sortedKeys(keys).map(k => `Table ${tableName(k)}`));
  await expect(page.locator('[data-overview] p').filter({ visible: true }), 'the greyed tables come with the donation text').toHaveText([...DONATION]);
  const donate = page.locator('[data-overview]').getByRole('link', { name: 'Donate', exact: true });
  await expect(donate).toBeVisible();
  await expect(donate).toBeEnabled();
  await expect.poll(() => page.evaluate(() => {
    const boxes = (s: string) => [...document.querySelectorAll(`[data-overview] ${s}`)].map(e => e.getBoundingClientRect());
    const o = document.querySelector('[data-overview]')!.getBoundingClientRect();
    const parts = [...boxes('p'), ...boxes('[data-donate]')], cells = boxes('[data-overview-cell]');
    const hint = { left: Math.min(...parts.map(b => b.left)), top: Math.min(...parts.map(b => b.top)), right: Math.max(...parts.map(b => b.right)), bottom: Math.max(...parts.map(b => b.bottom)) };
    const outside = [...cells, hint].filter(b => b.top < o.top - 0.5 || b.bottom > o.bottom + 0.5 || b.left < o.left - 0.5 || b.right > o.right + 0.5).length;
    return { parts: parts.length, cells: cells.length, covered: cells.filter(c => c.left < hint.right && hint.left < c.right && c.top < hint.bottom && hint.top < c.bottom).length, outside };
  }), 'the donation text and its Donate button cover no table, and the tables and the hint all fit in All tables').toEqual({ parts: DONATION.length + 1, cells: keys.length, covered: 0, outside: 0 });
  for (const key of keys) {
    const cell = page.getByRole('link', { name: `Table ${tableName(key)}` });
    if (greyed.includes(key)) await expect(cell, key).toBeDisabled();
    else await expect(cell, key).toBeEnabled();
    const logos = cell.getByRole('img', { name: / logo$/ });
    expect((await logos.evaluateAll(ls => ls.map(l => l.getAttribute('alt')))).sort(), key).toEqual(snapshot.tables[key].state.players.map(p => `${p.name} logo`).sort());
  }
  await page.getByRole('link', { name: `Table ${tableName(DEFAULT_TABLE)}` }).click();
  await at(DEFAULT_TABLE);
  await sides(DEFAULT_TABLE);
  await caption(DEFAULT_TABLE);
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
  await at(DEFAULT_TABLE);
  expect(address(page)).toBe('/');
  expect(await seen()).toEqual(['/']);
  await page.getByRole('region', { name: 'Live table' }).getByRole('button', { name: 'Stats', exact: true }).click();
  await expect(page.locator('#stats')).toBeInViewport({ ratio: 0.5 });
  await page.reload();
  await at(DEFAULT_TABLE);
  await expect(page.locator('[data-desk-table]').first()).toBeInViewport();
  expect(await page.evaluate(() => scrollY)).toBe(0);
  expect(address(page)).toBe('/');
  expect(await seen()).toEqual(['/']);
  await expect(page.locator('#race-panel')).toBeAttached();
  await page.keyboard.press('Escape');
  await expect(overview(page), 'the reload kept 5/10 opened from All tables, so Escape goes back there').toHaveCount(keys.length);
  const fresh = await context.newPage();
  await routeToFrozenEngine(fresh);
  await fresh.goto('/');
  await expect.poll(() => readTable(fresh)).toEqual(expectedTable(snapshot.tables[DEFAULT_TABLE]));
  await expect(allTables(fresh)).toBeVisible();
});

test('old ?t= and ?tables=1 links open their view once and the address becomes /, an unknown or greyed table or an old hash falls back to the default, and an old path lands on / with the tables', async ({ page }) => {
  const snapshot = await frozenSnapshot();
  const landing = expectedTable(snapshot.tables[DEFAULT_TABLE]);
  expect(snapshot.tables['25-50-200bb'].off).toBe(true);
  const errors: string[] = [];
  page.on('pageerror', e => errors.push(e.message));
  await routeToFrozenEngine(page);
  await page.goto('/?tables=1');
  await expect(overview(page)).toHaveCount(Object.keys(snapshot.tables).length);
  await expect.poll(() => address(page)).toBe('/');
  await page.goto(`/?t=${DEFAULT_TABLE}`);
  await expect.poll(() => readTable(page)).toEqual(landing);
  await expect.poll(() => address(page)).toBe('/');
  await expect(page.locator('#race-panel')).toBeAttached();
  await page.keyboard.press('Escape');
  await expect(overview(page), '?t= opened 5/10 as its own view').toHaveCount(Object.keys(snapshot.tables).length);
  for (const old of ['/?t=no-such-table', '/?t=25-50-200bb', '/#stats', '/stats/kimi-k2']) {
    await page.goto(old);
    if (!old.startsWith('/#')) await expect.poll(() => address(page), { message: old }).toBe('/');
    await expect.poll(() => readTable(page), { message: old }).toEqual(landing);
    await expect(allTables(page)).toBeVisible();
    await expect(page.locator('dialog[open]'), old).toHaveCount(0);
  }
  await page.goto('about:blank');
  await page.goto('/#stats');
  await expect.poll(() => address(page)).toBe('/');
  await expect.poll(() => readTable(page)).toEqual(landing);
  expect(await page.evaluate(() => scrollY), 'an old #stats link loaded afresh lands at the top').toBe(0);
  expect(errors).toEqual([]);
});

test('/robots.txt allows every crawler and names the sitemap, /sitemap.xml lists the home page, the home page names / as canonical, /about, /stats and a path under each redirect to / by their own rule and keep their query, and an unknown path and the deleted /a still land on /', async ({ page, request }) => {
  const robots = await request.get('/robots.txt', { maxRedirects: 0 });
  expect(robots.status()).toBe(200);
  const robotsText = await robots.text();
  expect(robotsText).toMatch(/^User-Agent: \*$/m);
  expect(robotsText).toMatch(/^Allow: \/$/m);
  expect(robotsText).toMatch(/^Sitemap: https:\/\/no-llmit\.com\/sitemap\.xml$/m);
  const sitemap = await request.get('/sitemap.xml', { maxRedirects: 0 });
  expect(sitemap.status()).toBe(200);
  expect([...(await sitemap.text()).matchAll(/<loc>([^<]*)<\/loc>/g)].map(m => m[1])).toEqual(['https://no-llmit.com/']);
  for (const old of ['/about', '/about/x', '/stats', '/stats/x']) {
    const moved = await request.get(old, { maxRedirects: 0 });
    expect([moved.status(), moved.headers().location], old).toEqual([307, '/']);
    expect(moved.headers()['content-type'] ?? '', `${old} is sent on by its own rule, not by the page for unknown paths`).not.toContain('text/html');
  }
  for (const old of ['/about', '/about/x', '/stats', '/stats/x']) {
    const moved = await request.get(`${old}?tables=1`, { maxRedirects: 0 });
    expect([moved.status(), moved.headers().location], `${old} keeps its query`).toEqual([307, '/?tables=1']);
  }
  await routeToFrozenEngine(page);
  await page.goto('/');
  await expect(page.locator('link[rel="canonical"]')).toHaveAttribute('href', 'https://no-llmit.com');
  for (const gone of ['/no-such-page', '/a']) {
    await page.goto(gone);
    await expect.poll(() => address(page), gone).toBe('/');
  }
});

test('a table opened as its own view is left behind when / is opened again, by the address bar or from inside the page', async ({ page }) => {
  const snapshot = await frozenSnapshot();
  const view = () => page.evaluate(() => (window.history.state as { view?: unknown } | null)?.view);
  const openOwn = async () => {
    await allTables(page).click();
    await page.getByRole('link', { name: `Table ${tableName(DEFAULT_TABLE)}` }).click();
    await expect.poll(view).toEqual({ t: DEFAULT_TABLE, tables: true });
    await expect.poll(() => readTable(page)).toEqual(expectedTable(snapshot.tables[DEFAULT_TABLE]));
  };
  const reopenings = {
    'page.goto': async () => { await page.goto('/'); },
    'location.href': async () => {
      const loaded = page.waitForEvent('load');
      await page.evaluate(url => { location.href = url; }, '/');
      await loaded;
    },
  };
  await routeToFrozenEngine(page);
  await page.goto('/');
  for (const [how, reopen] of Object.entries(reopenings)) {
    await openOwn();
    await reopen();
    await expect.poll(() => readTable(page), { message: how }).toEqual(expectedTable(snapshot.tables[DEFAULT_TABLE]));
    await expect.poll(view, { message: how }).toEqual({ t: null, tables: false });
  }
});
