import { readFileSync } from 'node:fs';
import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { brotliDecompressSync } from 'node:zlib';
import { expect, test, type Page } from '@playwright/test';
import { DEFAULT_TABLE, addressTrail, engineSnapshot, engineStats, expectedTable, frozenSnapshot, readTable, routeToCrowdEngine, routeToFrozenEngine, routeToStatsEngine, sortedKeys, tableName } from './fixture/table';
import { CROWD_ENGINE_URL, STATS_ENGINE_URL } from './fixture/ports';
import { signed } from '../src/lib/format';
import { ALL_LLMS } from '../src/lib/families';
import { STAT_DEFINITIONS, type ProfileKey } from '../src/lib/stats';
import { defaultTableOf } from '../src/lib/tableSwitches';

const PROFILES_BY_HAND = [
  ['GPT-OSS 20B', '8', '+981', '−218', '63%', '38%', '0%', '1.7', '100%', '0%', '100%', '60%', '0%', '4.2%'],
  ['Llama 3.1 8B', '3', '+283', '+283', '33%', '33%', '0%', '—', '—', '—', '0%', '—', '33%', '0.0%'],
  ['Claude Haiku 5.5', '8', '−588', '+612', '71%', '29%', '50%', '1.0', '50%', '0%', '67%', '75%', '0%', '0.0%'],
  ['Gemma 3 12B', '5', '−800', '−800', '100%', '50%', '67%', '1.0', '100%', '100%', '33%', '0%', '0%', '7.7%'],
];

const MATCHUPS_BY_HAND: Record<string, Record<string, string>> = {
  'GPT-OSS 20B': { 'Llama 3.1 8B': '0.0', 'Claude Haiku 5.5': '+525.0', 'Gemma 3 12B': '+730.0' },
  'Llama 3.1 8B': { 'GPT-OSS 20B': '0.0', 'Claude Haiku 5.5': '+300.0', 'Gemma 3 12B': 'never sat together' },
  'Claude Haiku 5.5': { 'GPT-OSS 20B': '−525.0', 'Llama 3.1 8B': '−300.0', 'Gemma 3 12B': '+70.0' },
  'Gemma 3 12B': { 'GPT-OSS 20B': '−730.0', 'Llama 3.1 8B': 'never sat together', 'Claude Haiku 5.5': '−70.0' },
};

const HIGHER_TABLE = '10-20-200bb';
const NEVER = 'never sat together';
type Vs = Record<string, { net_chips: number; hands: number; pots: number }>;
type Played = { name: string; hands: number; bb100: number; vs?: Vs };
type Fixture = { seated: string[]; models: Played[]; scope: { big_blind: number; hands: number }; tables: { key: string; hands: number; models: Played[] }[] };
const fixtureOf = async (engine: string) => (await engineStats(engine)) as Fixture;

const cellText = (raw: string) => raw.replace(/[▲▼]/g, '').replace(/95% range.*$/, '').trim();
const settled = (page: Page) => expect(page.locator('.stats-room[data-glide]')).toHaveCount(0);

const tableRows = (page: Page, id: string) => page.locator(`#${id} table tbody tr`).evaluateAll(rows =>
  rows.map(r => [...r.children].map(c => (c.textContent ?? '').trim())));

const openTile = async (page: Page, panel: string) => {
  await page.locator(panel).click({ position: { x: 30, y: 20 }, scroll: 'none' });
  await settled(page);
  await expect(page.locator(panel)).toBeFocused();
};
const closeTile = async (page: Page) => {
  await page.keyboard.press('Escape');
  await settled(page);
};
const showStats = async (page: Page) => {
  await page.getByRole('region', { name: 'Live table' }).getByRole('button', { name: 'Stats', exact: true }).click();
  await expect(page.locator('#race-panel [data-pill]').first()).toBeVisible({ timeout: 20_000 });
  await expect.poll(() => page.locator('#stats').evaluate(e => Math.abs(e.getBoundingClientRect().top))).toBeLessThan(1);
  await settled(page);
};

const headers = (page: Page, id: string) => page.locator(`#${id} table thead th`).evaluateAll(ths => ths.map(th => (th.textContent ?? '').trim()));
const PROFILE_COLUMNS: [string, ProfileKey][] = [
  ['Hands', 'hands'], ['bb/100', 'bb100'], ['All-in EV', 'aiev_bb100'], ['VPIP', 'vpip'], ['PFR', 'pfr'], ['3-bet', 'three_bet'], ['AF', 'af'],
  ['C-bet', 'cbet'], ['Fold to c-bet', 'fold_to_cbet'], ['WTSD', 'wtsd'], ['W$SD', 'wsd'], ['Fold when check free', 'fold_when_check_free'], ['Misses', 'miss_rate'],
];

async function arrowTo(page: Page, arrow: string, to: string, from: string) {
  await page.keyboard.press(arrow);
  await expect.poll(async () => isDeepStrictEqual(await readTable(page), expectedTable((await engineSnapshot(STATS_ENGINE_URL)).tables[to])), { message: `${arrow} shows ${to}` }).toBe(true);
  await expect(page.locator('[data-table-nav]'), `${to} has landed`).not.toHaveCSS('pointer-events', 'none');
  await expect(page.getByRole('group', { name: 'Neighbour tables' }).getByRole('button', { name: tableName(from).replace(', ', ' · '), exact: true })).toBeEnabled();
}

test('the right and left arrow keys move between the two tables, Stats shows the hand-computed figures of the fixture hands in Profiles and Matchups, a model profile opens from Profiles and Back or Escape closes it, every view keeps the address at /, and the About cue goes on to About', async ({ page }) => {
  const seen = await addressTrail(page);
  const played = (await fixtureOf(STATS_ENGINE_URL)).models.filter(m => m.hands > 0).map(m => m.name);
  await routeToStatsEngine(page);
  await page.goto('/');
  await expect(page.getByRole('group', { name: 'Neighbour tables' }).getByRole('button', { name: tableName(HIGHER_TABLE).replace(', ', ' · '), exact: true })).toBeEnabled();
  await arrowTo(page, 'ArrowRight', HIGHER_TABLE, DEFAULT_TABLE);
  await arrowTo(page, 'ArrowLeft', DEFAULT_TABLE, HIGHER_TABLE);
  await page.getByRole('button', { name: 'Stats', exact: true }).click();
  await expect(page.locator('#race-panel [data-pill]').first()).toBeVisible({ timeout: 20_000 });
  await page.locator('#race-panel').click();
  await settled(page);
  await expect(page.locator('#race-panel')).toBeFocused();
  await expect.poll(() => headers(page, 'stats-panel')).toEqual(['Model', 'Hands', 'VPIP', 'PFR', 'AF']);
  await closeTile(page);
  await openTile(page, '#stats-panel');
  await expect.poll(async () => (await headers(page, 'stats-panel')).filter(h => !['Results', 'Preflop', 'Postflop', 'Mistakes'].includes(h)))
    .toEqual(['Model', ...PROFILE_COLUMNS.map(([label, key]) => `${label} ${STAT_DEFINITIONS[key]}`)]);
  await expect.poll(async () => (await tableRows(page, 'stats-panel')).filter(r => r[1] !== '—').map(r => r.map(cellText))).toEqual(PROFILES_BY_HAND);
  const expected = Object.fromEntries(played.map(row => [row, Object.fromEntries(played.filter(col => col !== row).map(col => [col, MATCHUPS_BY_HAND[row]?.[col] ?? NEVER]))]));
  await closeTile(page);
  await openTile(page, '#pairwise-panel');
  await page.locator('#pairwise-panel').getByRole('button', { name: 'All tables' }).click();
  await expect.poll(async () => {
    const columns = (await page.locator('#pairwise-panel table thead th').allTextContents()).slice(1).map(h => h.trim());
    const rows = await tableRows(page, 'pairwise-panel');
    return Object.fromEntries(rows.map(([name, ...cells]) => [name, Object.fromEntries(cells.flatMap((c, i) => columns[i] === name ? [] : [[columns[i], c.includes(NEVER) ? NEVER : c.split(' ')[0].replace(/^([−+]?[\d,.]+)\1$/, '$1')]]))]));
  }).toEqual(expected);
  await page.keyboard.press('Escape');
  await settled(page);
  await page.locator('#stats-panel').click({ position: { x: 30, y: 20 } });
  await expect(page.locator('#stats-panel')).toBeInViewport();
  await settled(page);
  const dialog = page.locator('dialog[open]');
  const name = page.locator('#stats-panel [data-model]').first();
  await name.click();
  await expect(dialog).toBeVisible();
  await page.locator('dialog[open] [data-model]').first().click();
  await expect(dialog).toBeVisible();
  await page.goBack();
  await expect(dialog).toHaveCount(0);
  await expect(page.locator('#stats-panel')).toBeInViewport();
  await name.click();
  await expect(dialog).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await page.locator('#stats [data-about-next]').click({ timeout: 2_000 });
  const about = page.locator('article[data-about]');
  await expect(about.getByRole('tablist', { name: 'About' })).toBeInViewport();
  for (const tab of ['How', 'Why', 'Next']) {
    await about.getByRole('tab', { name: tab, exact: true }).click();
    await expect(about.getByRole('tab', { name: tab, exact: true })).toHaveAttribute('aria-selected', 'true');
  }
  expect(new URL(page.url()).pathname + new URL(page.url()).search + new URL(page.url()).hash).toBe('/');
  expect(await seen()).toEqual(['/']);
});

test('the details sheet of a model draws its line, its 95% band, every hand mark in full and, as its last value, the big blinds it won', async ({ page }) => {
  const { models } = await engineStats(STATS_ENGINE_URL);
  await routeToStatsEngine(page);
  await page.goto('/');
  await page.getByRole('button', { name: 'Stats', exact: true }).click();
  await expect(page.locator('#race-panel [data-pill]').first()).toBeVisible({ timeout: 20_000 });
  await settled(page);
  await page.locator('#stats-panel').click({ position: { x: 30, y: 20 } });
  await settled(page);
  for (const [name, hands] of [['GPT-OSS 20B', 8], ['Llama 3.1 8B', 3]] as const) {
    const m = models.find(x => x.name === name)!;
    const won = signed((m.bb100 * m.hands) / 100);
    await page.locator(`#stats-panel [data-model="${name}"]`).click();
    const chart = page.locator('dialog[open]').getByLabel(/^Big blinds won over hands played/);
    await expect(chart).toHaveAttribute('aria-label', `Big blinds won over hands played. ${name} ${won} bb after ${hands} hands. Shaded: 95% band for ${name}.`);
    await expect(chart.locator('path[fill="none"]')).toHaveAttribute('d', /^M.+L/);
    await expect(chart.locator('path:not([fill="none"])')).toHaveAttribute('d', /^M.+L.+Z$/);
    await expect(chart.locator('[data-last-value]')).toHaveText(won);
    await expect(chart.locator('[data-hand-mark]').last()).toHaveText(String(hands));
    await expect(chart.locator('[data-hand-mark]').last()).toHaveCSS('opacity', '1');
    await page.keyboard.press('Escape');
    await expect(chart).toHaveCount(0);
  }
});

test('a click on a column header of the opened Profiles table sorts it best first and marks that column alone as sorted, a second click turns the order round, and a missing figure stays last both times', async ({ page }) => {
  await routeToStatsEngine(page);
  await page.goto('/');
  await page.getByRole('button', { name: 'Stats', exact: true }).click();
  await expect(page.locator('#race-panel [data-pill]').first()).toBeVisible({ timeout: 20_000 });
  await settled(page);
  await page.locator('#stats-panel').click({ position: { x: 30, y: 20 } });
  await expect(page.locator('#stats-panel')).toBeInViewport();
  await settled(page);
  const card = page.locator('#stats-panel');
  const marked = () => card.locator('thead th[aria-sort]:not([aria-sort="none"])').evaluateAll(ths => ths.map(th => [th.querySelector('button')?.textContent, th.getAttribute('aria-sort')]));
  const column = async (label: string) => (await tableRows(page, 'stats-panel')).filter(r => r[1] !== '—').map(r => cellText(r[1 + PROFILE_COLUMNS.findIndex(([l]) => l === label)]));
  await expect.poll(marked).toEqual([['bb/100', 'descending']]);
  for (const [label, best, bestFirst, turned] of [
    ['W$SD', 'descending', ['75%', '60%', '0%', '—'], ['0%', '60%', '75%', '—']],
    ['Misses', 'ascending', ['0.0%', '0.0%', '4.2%', '7.7%'], ['7.7%', '4.2%', '0.0%', '0.0%']],
  ] as const) {
    const header = card.getByRole('button', { name: label, exact: true });
    await header.click();
    await expect.poll(marked).toEqual([[label, best]]);
    await expect.poll(() => column(label), `${label}, first click`).toEqual(bestFirst);
    await header.click();
    await expect.poll(marked).toEqual([[label, best === 'descending' ? 'ascending' : 'descending']]);
    await expect.poll(() => column(label), `${label}, second click`).toEqual(turned);
  }
});

test('with only 5/10 running, the Matchups table picker lists every table in order with All tables last, 5/10 chosen, and the greyed tables cannot be chosen', async ({ page }) => {
  const snapshot = await frozenSnapshot();
  const keys = sortedKeys(Object.keys(snapshot.tables));
  expect(keys.filter(k => !snapshot.tables[k].off)).toEqual([DEFAULT_TABLE]);
  await routeToFrozenEngine(page);
  await page.goto('/');
  await expect.poll(() => readTable(page)).toEqual(expectedTable(snapshot.tables[DEFAULT_TABLE]));
  await page.getByRole('region', { name: 'Live table' }).getByRole('button', { name: 'Stats', exact: true }).click();
  await expect(current(page)).toHaveAttribute('data-bar-item', 'stats');
  await expect(page.locator('#race-panel svg').first()).toBeVisible();
  await settled(page);
  await page.locator('#pairwise-panel').click({ position: { x: 30, y: 20 }, scroll: 'none' });
  await settled(page);
  const group = page.locator('#pairwise-panel').getByRole('group', { name: 'Table' });
  await expect(group.getByRole('button')).toHaveText([...keys.map(stakesOf), 'All tables']);
  await expect(group.getByRole('button', { disabled: false })).toHaveText([stakesOf(DEFAULT_TABLE), 'All tables']);
  await expect(group.getByRole('button', { name: stakesOf(DEFAULT_TABLE), exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator(`#pairwise-panel [data-mu-table="${DEFAULT_TABLE}"]`)).toHaveCount(1);
});

test('the crowd engine loaded every hand of the web fixture, half of them at each of its two tables', async () => {
  const fixture = brotliDecompressSync(readFileSync(path.join(__dirname, 'fixture', 'snapshot.jsonl.br'))).toString('utf8').split('\n').filter(Boolean).length;
  const { scope, tables } = await fixtureOf(CROWD_ENGINE_URL);
  expect(scope.hands).toBe(fixture);
  expect(Object.fromEntries(tables.map(t => [t.key, t.hands]))).toEqual({ '5-10-200bb': fixture / 2, '10-20-200bb': fixture / 2 });
});

const totalAmong = (m: Played, shown: string[], bigBlind: number) => {
  const vs = Object.entries(m.vs ?? {});
  if (vs.every(([o]) => shown.includes(o))) return m.bb100;
  const net = vs.filter(([o]) => shown.includes(o) && o !== m.name).reduce((a, [, v]) => a + v.net_chips, 0);
  return (net / bigBlind / m.hands) * 100;
};
const seatedLineup = (rows: Played[], seated: string[], bigBlind: number) => {
  const at = (n: string) => rows.find(m => m.name === n);
  const none = (n: string) => { const m = at(n); return !m || m.hands === 0 || !Object.entries(m.vs ?? {}).some(([o, v]) => o !== n && seated.includes(o) && v.hands > 0); };
  const ranked = seated.filter(n => !none(n)).sort((a, b) => totalAmong(at(b)!, seated, bigBlind) - totalAmong(at(a)!, seated, bigBlind));
  return [...ranked, ...seated.filter(none)];
};
const stakesOf = (key: string) => key.split('-').slice(0, 2).join('/');
const current = (page: Page) => page.locator('[data-desk-bar] [aria-current="page"]');

const offRightEdge = (page: Page) => page.evaluate(() => {
  const host = document.querySelector<HTMLElement>('#pairwise-panel .panel-scroll')!;
  const total = document.querySelector<HTMLElement>('#pairwise-panel [data-cell$="|"]')!;
  const r = host.getBoundingClientRect(), k = r.width / host.offsetWidth;
  return Math.max(Math.abs(r.left + (host.clientLeft + host.clientWidth) * k - total.getBoundingClientRect().right), (host.scrollWidth - host.clientWidth) * k);
});

async function wheelOver(page: Page, selector: string) {
  const box = (await page.locator(selector).first().boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.wheel(0, 100);
}

test('with many models the opened Matchups card ranks each table\'s seated models and All tables by bb/100 among those shown and spans the card\'s width up to the Total column at 1440 and 2000 wide, a focused cell of one table shows the pair\'s hands and pots in the tip and the arrow keys move between cells, Profiles lists the 9 seated and every model once with All models, and the wheel pages from Stats and an opened card to About, stops there, and comes back', async ({ page }) => {
  const { models, seated, scope, tables: listed } = await fixtureOf(CROWD_ENGINE_URL);
  const byStakes = [...listed].sort((a, b) => Number(a.key.split('-')[1]) - Number(b.key.split('-')[1]));
  const main = byStakes.find(t => t.key === defaultTableOf(byStakes.map(x => x.key)))!;
  const tables = [main, ...byStakes.filter(t => t !== main)];
  const played = models.filter(m => m.hands > 0);
  const retired = played.map(m => m.name).filter(n => !ALL_LLMS.includes(n));
  const everyName = new Set([...seated, ...played.map(m => m.name), ...ALL_LLMS]);
  expect(seated).toHaveLength(9);
  expect(tables.some(t => t.models.some(m => m.hands > 0 && !seated.includes(m.name)))).toBe(true);
  expect(retired.length).toBeGreaterThan(0);
  await routeToCrowdEngine(page);
  await page.goto('/');
  await expect(page.getByRole('group', { name: 'Neighbour tables' }).getByRole('button', { name: 'All tables' })).toBeVisible();
  await page.getByRole('region', { name: 'Live table' }).getByRole('button', { name: 'Stats', exact: true }).click();
  await expect(current(page)).toHaveAttribute('data-bar-item', 'stats');
  await expect(page.locator('#race-panel svg').first()).toBeVisible();
  await settled(page);
  await page.locator('#pairwise-panel').click({ position: { x: 30, y: 20 }, scroll: 'none' });
  await settled(page);
  const card = page.locator('#pairwise-panel');
  const group = card.getByRole('group', { name: 'Table' });
  await expect(group.getByRole('button')).toHaveText([...byStakes.map(t => stakesOf(t.key)), 'All tables']);
  await expect(group.getByRole('button', { name: stakesOf(main.key), exact: true })).toHaveAttribute('aria-pressed', 'true');
  const shownRows = () => card.locator('[data-row-name] [translate=no]').evaluateAll(es => es.map(e => (e.textContent ?? '').trim()));
  for (const t of [...tables, null]) {
    const rows = (t ? t.models : models).filter(m => m.hands > 0);
    if (t !== main) await group.getByRole('button', { name: t ? stakesOf(t.key) : 'All tables', exact: true }).click();
    await expect(card.locator(`[data-mu-table="${t?.key ?? ''}"]`)).toHaveCount(1);
    await expect(card.locator('[data-mu-table]')).toHaveCount(1);
    if (t) await expect.poll(shownRows, { message: t.key }).toEqual(seatedLineup(rows, seated, scope.big_blind));
    else {
      await expect.poll(async () => new Set(await shownRows())).toEqual(new Set(rows.map(r => r.name)));
      const bb = (await shownRows()).map(n => rows.find(r => r.name === n)!.bb100);
      expect(bb).toEqual([...bb].sort((a, b) => b - a));
    }
    const shown = await shownRows();
    const first = rows.find(p => p.name === shown[0])!;
    await expect(card.locator(`[data-cell="${first.name}|"] .sr-only`)).toHaveText(new RegExp(`^${first.name} ${signed(totalAmong(first, shown, scope.big_blind)).replace(/[+.]/g, '\\$&')} bb/100 `));
    await expect.poll(() => offRightEdge(page), { message: `${t?.key ?? 'All tables'} at 1440` }).toBeLessThanOrEqual(2);
  }
  await page.setViewportSize({ width: 2000, height: 1200 });
  await expect.poll(() => offRightEdge(page), { message: 'All tables at 2000' }).toBeLessThanOrEqual(2);
  await group.getByRole('button', { name: stakesOf(main.key), exact: true }).click();
  await expect(card.locator(`[data-mu-table="${main.key}"]`)).toHaveCount(1);
  await expect(card.locator('[data-mu-table]')).toHaveCount(1);
  await expect.poll(() => offRightEdge(page), { message: `${main.key} at 2000` }).toBeLessThanOrEqual(2);
  const order = await shownRows();
  const vs = main.models.find(m => m.name === order[0])!.vs!;
  const pal = order.slice(1, -1).find(o => (vs[o]?.hands ?? 0) > 0)!;
  const { hands, pots } = vs[pal];
  await card.locator(`td[data-cell="${order[0]}|${pal}"]`).focus();
  await expect(page.getByRole('tooltip')).toContainText(`${hands.toLocaleString('en-US')} ${hands === 1 ? 'hand' : 'hands'} together`);
  await expect(page.getByRole('tooltip')).toContainText(`${pots.toLocaleString('en-US')} ${pots === 1 ? 'pot' : 'pots'} both played`);
  await page.keyboard.press('ArrowRight');
  await expect(card.locator(`td[data-cell="${order[0]}|${order[order.indexOf(pal) + 1]}"]`)).toBeFocused();
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.keyboard.press('Escape');
  await settled(page);
  await page.locator('#stats-panel').click({ position: { x: 30, y: 20 }, scroll: 'none' });
  await settled(page);
  const profileNames = () => page.locator('#stats-panel tbody tr.card-row th[scope=row] [title]').evaluateAll(es => es.map(e => e.getAttribute('title') ?? ''));
  await expect.poll(async () => (await profileNames()).sort()).toEqual([...seated].sort());
  await page.locator('#stats-panel').getByRole('button', { name: /^All models/ }).click();
  await expect.poll(async () => (await profileNames()).sort()).toEqual([...everyName].sort());
  await page.keyboard.press('Escape');
  await settled(page);
  await page.locator('#stats-panel').click({ position: { x: 30, y: 20 }, scroll: 'none' });
  await settled(page);
  await expect(page.locator('#stats-panel')).toBeFocused();
  await wheelOver(page, '#stats-panel');
  await expect(current(page)).toHaveAttribute('data-bar-item', 'about');
  const about = page.getByRole('tablist', { name: 'About' });
  await expect(about).toBeInViewport();
  await expect(page.locator('#about[data-end]')).toHaveCount(1);
  await page.waitForTimeout(800);
  const y = await page.evaluate(() => window.scrollY);
  await page.mouse.wheel(0, 100);
  await page.waitForTimeout(800);
  await expect(current(page)).toHaveAttribute('data-bar-item', 'about');
  expect(await page.evaluate(() => window.scrollY)).toBe(y);
  await page.mouse.wheel(0, -100);
  await expect(current(page)).toHaveAttribute('data-bar-item', 'stats');
  await settled(page);
  await wheelOver(page, '#race-panel svg');
  await expect(current(page)).toHaveAttribute('data-bar-item', 'about');
  await expect(page.locator('article[data-about]')).toBeVisible();
});

const pickedRows = (page: Page) => page.locator('tr[aria-selected="true"]');
const middleOf = async (page: Page, selector: string) => {
  const box = (await page.locator(selector).boundingBox())!;
  return [box.x + box.width / 2, box.y + box.height / 2] as const;
};
const onlyOpen = async (page: Page, panel: string) => {
  await expect(page.locator(panel)).toBeFocused();
  await expect.poll(async () => Math.round((await page.locator(panel).boundingBox())!.width)).toBeGreaterThan(1300);
  await expect(page.locator('dialog[open]')).toHaveCount(0);
  await expect(pickedRows(page)).toHaveCount(0);
};

const stopTime = async (page: Page) => page.clock.pauseAt(await page.evaluate(() => Date.now() + 1000));
const partOfTheOpening = async (page: Page, ms: number) => {
  await page.clock.runFor(ms);
  await expect(page.locator('.stats-room[data-bare]')).toHaveCount(1);
};

for (const panel of ['#race-panel', '#stats-panel', '#pairwise-panel']) {
  test(`three quick clicks on ${panel} open it and do nothing in it`, async ({ page }) => {
    await page.clock.install();
    await routeToCrowdEngine(page);
    await page.goto('/');
    await showStats(page);
    const at = await middleOf(page, panel);
    await stopTime(page);
    await page.mouse.click(...at);
    for (const ms of [100, 300]) {
      await partOfTheOpening(page, ms);
      await page.mouse.click(...at);
    }
    await page.clock.resume();
    await settled(page);
    await onlyOpen(page, panel);
  });

  test(`a click made while ${panel} opens does nothing in it when the browser handles it after the opening`, async ({ page }) => {
    await routeToCrowdEngine(page);
    await page.goto('/');
    await showStats(page);
    const at = await middleOf(page, panel);
    let second: Promise<void> | undefined;
    await page.route('**/opening-ends', async route => {
      second = page.mouse.click(...at);
      await route.fulfill();
    });
    await page.evaluate(() => window.addEventListener('glideend', () => {
      const block = new XMLHttpRequest();
      block.open('GET', '/opening-ends', false);
      block.send();
      const ended = performance.now();
      window.addEventListener('click', e => { document.documentElement.dataset.clickWaited = String(e.timeStamp < ended); }, { capture: true, once: true });
    }, { once: true }));
    await page.mouse.click(...at);
    await expect(page.locator('html')).toHaveAttribute('data-click-waited', 'true');
    await second;
    await settled(page);
    await onlyOpen(page, panel);
  });
}

test('clicks on Matchups while Profiles opens leave Profiles open and picks nothing in it', async ({ page }) => {
  await page.clock.install();
  await routeToCrowdEngine(page);
  await page.goto('/');
  await showStats(page);
  const profiles = await middleOf(page, '#stats-panel');
  const matchups = await middleOf(page, '#pairwise-panel');
  await stopTime(page);
  await page.mouse.click(...profiles);
  await partOfTheOpening(page, 100);
  await page.mouse.click(...matchups);
  await partOfTheOpening(page, 100);
  await page.mouse.click(matchups[0], matchups[1] + 60);
  await page.clock.resume();
  await settled(page);
  await onlyOpen(page, '#stats-panel');
});

test('Escape closes an opened tile and puts the focus on it, a second Escape changes nothing, and Escape while a tile opens is ignored', async ({ page }) => {
  await routeToCrowdEngine(page);
  await page.goto('/');
  await showStats(page);
  for (const panel of ['#race-panel', '#stats-panel', '#pairwise-panel']) {
    const width = (await page.locator(panel).boundingBox())!.width;
    await page.locator(panel).click({ position: { x: 30, y: 20 }, scroll: 'none' });
    await page.waitForTimeout(150);
    await page.keyboard.press('Escape');
    await settled(page);
    await onlyOpen(page, panel);
    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');
    await settled(page);
    await expect(page.locator(panel)).toBeFocused();
    await expect(page.locator(panel)).toBeInViewport({ ratio: 1 });
    expect((await page.locator(panel).boundingBox())!.width).toBeCloseTo(width, 0);
  }
});

test('at 1280 by 720, 1440 by 900 and 1920 by 1080 the Matchups tile of six models fills the room of its card with its names and its table, ends its last row inside it, and prints a number in every cell where two models met', async ({ page }) => {
  const stats = await engineStats(CROWD_ENGINE_URL);
  const seated = stats.seated!.slice(0, 6);
  const engine = await routeToFrozenEngine(page);
  await page.goto('/');
  await showStats(page);
  await engine.push({ now: Date.now(), stats: { ...stats, seated } });
  const tile = page.locator('#pairwise-panel');
  await expect(tile.locator('[data-row-name]')).toHaveCount(seated.length);
  const met = tile.locator('td[data-cell]').filter({ hasText: ' together' }).filter({ hasNotText: NEVER });
  expect(await met.count()).toBeGreaterThan(0);
  const spare = () => tile.evaluate(card => {
    const box = (selector: string) => card.querySelector(selector)!.getBoundingClientRect();
    const room = box('.panel-scroll'), table = box('table'), names = box('[data-row-name]'), lastRow = box('tbody tr:last-child');
    return { left: names.left - room.left, right: room.right - table.right, bottom: room.bottom - table.bottom, belowLastRow: room.bottom - lastRow.bottom };
  });
  for (const [width, height] of [[1280, 720], [1440, 900], [1920, 1080]]) {
    const size = `${width} by ${height}`;
    await page.setViewportSize({ width, height });
    await expect.poll(async () => Math.max(...Object.values(await spare()).slice(0, 3).map(Math.abs)), { message: `spare room at ${size}` }).toBeLessThan(1);
    expect((await spare()).belowLastRow, `last row at ${size}`).toBeGreaterThan(0);
    await expect(met.locator('span[aria-hidden]'), `numbers at ${size}`).toHaveText(Array(await met.count()).fill(/^[+−]?[\d,.]+k?$/));
  }
});

test('the rows of the opened Profiles table share out the height of the card at 1440 by 900', async ({ page }) => {
  await routeToCrowdEngine(page);
  await page.goto('/');
  await showStats(page);
  await openTile(page, '#stats-panel');
  const heights = () => page.locator('#stats-panel tr.card-row').evaluateAll(rows => rows.map(r => Math.round(r.getBoundingClientRect().height)));
  await expect.poll(heights).toEqual(Array(9).fill(47));
});

test('the opened Profiles card stops changing its style with every model, sorted by Misses, at 2560 by 1440', async ({ page }) => {
  await page.setViewportSize({ width: 2560, height: 1440 });
  await routeToCrowdEngine(page);
  await page.goto('/');
  await showStats(page);
  await openTile(page, '#stats-panel');
  const card = page.locator('#stats-panel');
  await card.getByRole('button', { name: /^All models/ }).click();
  await card.getByRole('button', { name: 'Misses', exact: true }).click();
  await expect(card.locator('th[aria-sort="ascending"]')).toContainText('Misses');
  await page.waitForTimeout(1000);
  const changes = await card.evaluate(el => new Promise<number>(done => {
    let n = 0;
    const watch = new MutationObserver(records => { n += records.length; });
    watch.observe(el, { attributes: true, attributeFilter: ['style'] });
    setTimeout(() => { watch.disconnect(); done(n); }, 2000);
  }));
  expect(changes).toBe(0);
});

test('the opened Profiles card does not scroll sideways, with the seated models and with all models', async ({ page }) => {
  await routeToCrowdEngine(page);
  await page.goto('/');
  await showStats(page);
  await openTile(page, '#stats-panel');
  const sideways = () => page.locator('#stats-panel .panel-scroll').evaluate(e => e.scrollWidth - e.clientWidth);
  await expect.poll(sideways).toBe(0);
  await page.locator('#stats-panel').getByRole('button', { name: /^All models/ }).click();
  await expect(page.locator('#stats-panel').getByRole('button', { name: 'Seated models only' })).toBeVisible();
  await expect.poll(sideways).toBe(0);
});

test('a size change while a tile is open, then Escape, stays on the statistics', async ({ page }) => {
  await routeToCrowdEngine(page);
  await page.goto('/');
  await showStats(page);
  await openTile(page, '#stats-panel');
  await page.setViewportSize({ width: 1200, height: 760 });
  await page.keyboard.press('Escape');
  await settled(page);
  await page.waitForTimeout(500);
  await expect(page.locator('#stats-panel')).toBeFocused();
  expect(await page.locator('#stats').evaluate(e => Math.abs(e.getBoundingClientRect().top))).toBeLessThan(1);
  await expect(current(page)).toHaveAttribute('data-bar-item', 'stats');
});

test('in a browser without the scrollend event, About is the current screen after a tile was opened and closed, and Stats goes back', async ({ page }) => {
  await page.addInitScript(() => window.addEventListener('scrollend', e => e.stopImmediatePropagation(), true));
  await routeToCrowdEngine(page);
  await page.goto('/');
  await showStats(page);
  await openTile(page, '#stats-panel');
  await closeTile(page);
  await page.locator('#about').evaluate(e => window.scrollTo({ top: e.getBoundingClientRect().top + window.scrollY, behavior: 'instant' }));
  await expect(current(page)).toHaveAttribute('data-bar-item', 'about');
  await expect(page.locator('#stats')).toHaveAttribute('inert', '');
  await page.locator('[data-desk-bar] [data-bar-item="stats"]').click();
  await expect(page.locator('#stats-panel')).toBeInViewport({ ratio: 1 });
  await expect(current(page)).toHaveAttribute('data-bar-item', 'stats');
});
