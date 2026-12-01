import { expect, test, type Page } from '@playwright/test';
import { routeToStatsEngine } from './fixture/table';
import { STATS_ENGINE_URL } from './fixture/ports';
import { batchIntersectionsUntilScrollEnd, mountStatsRoom } from './fixture/busy';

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

const NEVER = 'never sat together';
const statsFixture = async () => (await (await fetch(`${STATS_ENGINE_URL}/api/stats`)).json()) as { seated: string[]; models: { name: string; hands: number }[] };

const cellText = (raw: string) => raw.replace(/[▲▼]/g, '').replace(/95% range.*$/, '').trim();

async function statsAtAllTime(page: Page) {
  await routeToStatsEngine(page);
  await page.goto('/');
  await page.getByRole('button', { name: 'Stats', exact: true }).click();
  await expect(page.locator('#race-panel [data-race-clock]')).toBeVisible({ timeout: 20_000 });
  await page.locator('#race-panel').click();
  await expect(page.locator('.stats-room[data-glide]')).toHaveCount(0);
  await expect(page.locator('#race-panel')).toBeFocused();
  await page.getByRole('button', { name: 'Skip', exact: true }).click();
  await expect(page.locator('[data-scope]').first()).toHaveAttribute('data-scope', 'all time');
}

const tableRows = (page: Page, id: string) => page.locator(`#${id} table tbody tr`).evaluateAll(rows =>
  rows.map(r => [...r.children].map(c => (c.textContent ?? '').trim())));

const headers = (page: Page, id: string) => page.locator(`#${id} table thead th`).evaluateAll(ths => ths.map(th => (th.textContent ?? '').trim()));
const PROFILE_COLUMNS = ['Model', 'Hands', 'bb/100', 'All-in adj.', 'VPIP', 'PFR', '3-bet', 'AF', 'C-bet', 'Fold to c-bet', 'WTSD', 'W$SD', 'Fold when check free', 'Misses'];

test('Profiles shows the hand-computed figures of the fixture hands, best bb/100 first, under its columns and no model cost', async ({ page }) => {
  await statsAtAllTime(page);
  await expect.poll(() => headers(page, 'stats-panel')).toEqual(['Model', 'Hands', 'VPIP', 'PFR', 'AF']);
  await expect.poll(async () => (await headers(page, 'stats-card')).filter(h => !['Results', 'Preflop', 'Postflop', 'Mistakes'].includes(h))
    .map((h, i) => (h === PROFILE_COLUMNS[i] || h.startsWith(`${PROFILE_COLUMNS[i]} `) ? PROFILE_COLUMNS[i] : h))).toEqual(PROFILE_COLUMNS);
  await expect.poll(async () => (await tableRows(page, 'stats-card')).filter(r => r[1] !== '—').map(r => r.map(cellText))).toEqual(PROFILES_BY_HAND);
});

test('Matchups shows each pair\'s hand-computed bb/100 and the pair that never sat together', async ({ page }) => {
  const { seated } = await statsFixture();
  await statsAtAllTime(page);
  const expected = Object.fromEntries(seated.map(row => [row, Object.fromEntries(seated.filter(col => col !== row).map(col => [col, MATCHUPS_BY_HAND[row]?.[col] ?? NEVER]))]));
  await expect.poll(async () => {
    const columns = (await page.locator('#pairwise-card table thead th').allTextContents()).slice(1).map(h => h.trim());
    const rows = await tableRows(page, 'pairwise-card');
    return Object.fromEntries(rows.map(([name, ...cells]) => [name, Object.fromEntries(cells.flatMap((c, i) => columns[i] === name ? [] : [[columns[i], c.includes(NEVER) ? NEVER : c.split(' ')[0].replace(/^([−+]?[\d,.]+)\1$/, '$1')]]))]));
  }).toEqual(expected);
});

const matrix = (page: Page, at: string) => page.locator(`${at} table`).first().evaluate(t => ({
  columns: [...t.querySelectorAll('thead th')].slice(1).map(th => (th.textContent ?? '').trim()),
  rows: [...t.querySelectorAll('tbody tr')].map(tr => (tr.querySelector('th')?.textContent ?? '').trim()),
  cells: [...t.querySelectorAll('tbody tr')].map(tr => tr.querySelectorAll('td').length),
}));

async function nineSeated() {
  const { seated, models } = await statsFixture();
  const played = models.filter(m => m.hands > 0 && seated.includes(m.name)).map(m => m.name);
  expect(seated).toHaveLength(9);
  expect(played.length).toBeGreaterThan(1);
  expect(played.length).toBeLessThan(9);
  const order = [...Object.keys(MATCHUPS_BY_HAND).filter(n => played.includes(n)), ...seated.filter(n => !played.includes(n))];
  return { order, square: { columns: order, rows: order, cells: order.map(() => 9) } };
}

const unordered = (m: Awaited<ReturnType<typeof matrix>>) => ({ columns: [...m.columns].sort(), rows: [...m.rows].sort(), cells: m.cells });

test('Matchups seats all 9 seated models from the first hand, those without hands after the rest in seat order, in the tile and the opened card', async ({ page }) => {
  const { order, square } = await nineSeated();
  expect(order.slice(0, 4)).toEqual(['GPT-OSS 20B', 'Llama 3.1 8B', 'Claude Haiku 5.5', 'Gemma 3 12B']);
  await routeToStatsEngine(page);
  await page.goto('/');
  await page.getByRole('button', { name: 'Stats', exact: true }).click();
  await expect.poll(() => matrix(page, '#pairwise-panel').then(unordered)).toEqual(unordered(square));
  await page.locator('#pairwise-panel').click({ position: { x: 30, y: 20 } });
  await expect(page.locator('.stats-room[data-glide]')).toHaveCount(0);
  await page.getByRole('button', { name: 'Skip', exact: true }).click();
  await expect(page.locator('#pairwise-card [data-scope]').first()).toHaveAttribute('data-scope', 'all time');
  await expect.poll(() => matrix(page, '#pairwise-card')).toEqual(square);
  await expect.poll(() => matrix(page, '#pairwise-panel')).toEqual(square);
  await expect(page.locator('#pairwise-card table tbody tr').last().locator('td')).toHaveText(Array(9).fill(new RegExp(`${NEVER}|^$`)));
  await expect(page.locator('#pairwise-card').getByText('No shared pots yet.')).toHaveCount(0);
});

test('Matchups on the phone seats all 9 seated models too', async ({ page }) => {
  const { square } = await nineSeated();
  await page.setViewportSize({ width: 390, height: 844 });
  await routeToStatsEngine(page);
  await page.goto('/');
  await page.getByRole('button', { name: 'Stats', exact: true }).click();
  await expect.poll(() => matrix(page, '#pairwise-card').then(unordered)).toEqual(unordered(square));
});

for (const [tile, card] of [['race-panel', '[data-stage] > :first-child'], ['stats-panel', '#stats-card'], ['pairwise-panel', '#pairwise-card']] as const) {
  test(`the About cue stays under the opened ${tile.replace('-panel', '')} card and goes on to About`, async ({ page }) => {
    await routeToStatsEngine(page);
    await page.goto('/');
    await page.getByRole('button', { name: 'Stats', exact: true }).click();
    await expect(page.locator('#race-panel [data-race-clock]')).toBeVisible({ timeout: 20_000 });
    await page.locator(`#${tile}`).click({ position: { x: 30, y: 20 } });
    await expect(page.locator('.stats-room[data-glide]')).toHaveCount(0);
    const cue = page.locator(`${card} [data-about-next]`).first();
    await expect(cue).toBeInViewport();
    await cue.click({ timeout: 2_000 });
    await expect(page.getByRole('region', { name: 'About' }).first()).toBeInViewport();
  });
}

test('the Trends race plays after Stats also when a busy browser hands the chart its visibility changes in one batch', async ({ page }) => {
  await batchIntersectionsUntilScrollEnd(page, '#race-panel *');
  await routeToStatsEngine(page);
  await page.goto('/');
  await mountStatsRoom(page);
  await page.getByRole('button', { name: 'Stats', exact: true }).click();
  await expect(page.locator('#race-panel [data-race-clock]')).toBeVisible();
});

async function overviewAtAllTime(page: Page, query = '') {
  await page.setViewportSize({ width: 1440, height: 790 });
  await routeToStatsEngine(page);
  await page.goto(`/${query}`);
  await page.getByRole('button', { name: 'Stats', exact: true }).click();
  await expect(page.locator('#race-panel [data-race-clock]')).toBeVisible({ timeout: 20_000 });
  await page.locator('#race-panel').click({ position: { x: 30, y: 20 }, scroll: 'none' });
  await expect(page.locator('.stats-room[data-glide]')).toHaveCount(0);
  await page.getByRole('button', { name: 'Skip', exact: true }).click({ scroll: 'none' });
  await expect(page.locator('[data-scope]').first()).toHaveAttribute('data-scope', 'all time');
  await page.keyboard.press('Escape');
  await expect(page.locator('.stats-room[data-glide]')).toHaveCount(0);
}

test('the Matchups tile at 1440x790 draws 9 by 9 cells, all with figures or all colour only, each named with its figure', async ({ page }) => {
  await overviewAtAllTime(page);
  const tile = page.locator('#pairwise-panel');
  await expect(tile.locator('[data-figures]')).toHaveAttribute('data-figures', /^(true|false)$/);
  await expect(tile.locator('table thead th[scope=col]')).toHaveCount(9);
  await expect(tile.locator('table tbody tr')).toHaveCount(9);
  await expect(tile.locator('table tbody tr td')).toHaveCount(81);
  const figures = (await tile.locator('[data-figures]').getAttribute('data-figures')) === 'true';
  const cells = await tile.locator('td[data-hands]').evaluateAll(tds => tds.map(td => ({
    pair: td.getAttribute('data-cell')!,
    drawn: (td.querySelector('[aria-hidden]')?.textContent ?? '').trim(),
    title: td.getAttribute('title') ?? '',
  })));
  expect(cells.length).toBe(10);
  expect(new Set(cells.map(c => c.drawn !== '')).size).toBe(1);
  expect(cells.every(c => (c.drawn !== '') === figures)).toBe(true);
  for (const c of cells) {
    const [row, col] = c.pair.split('|');
    const figure = MATCHUPS_BY_HAND[row][col];
    await expect(tile.locator(`td[data-cell="${c.pair}"]`)).toHaveAccessibleName(new RegExp(`^${figure.replace(/[.+]/g, '\\$&')} bb/100 vs ${col} `));
    if (!figures) expect(c.title).toContain(`${row} ${figure} bb/100 vs ${col}`);
  }
});

test('with ?mu=top3 the Matchups tile lists the three most telling pairs once each, with the hand-computed figures', async ({ page }) => {
  await overviewAtAllTime(page, '?mu=top3');
  const rows = page.locator('#pairwise-panel li[data-pair]');
  await expect(rows).toHaveCount(3);
  await expect(page.locator('#pairwise-panel table')).toHaveCount(0);
  const shown = await rows.evaluateAll(lis => lis.map(li => [
    ...[...li.querySelectorAll('[data-name]')].map(n => (n.textContent ?? '').trim()),
    (li.querySelector('[data-bb]')?.textContent ?? '').trim(),
    (li.querySelector('[data-hands]')?.textContent ?? '').trim(),
  ]));
  expect(shown).toEqual([
    ['GPT-OSS 20B', 'Claude Haiku 5.5', '+525.0 bb/100', '8 hands together'],
    ['GPT-OSS 20B', 'Gemma 3 12B', '+730.0 bb/100', '5 hands together'],
    ['Claude Haiku 5.5', 'Gemma 3 12B', '+70.0 bb/100', '5 hands together'],
  ]);
  expect(new Set(shown.map(([a, b]) => [a, b].sort().join('|'))).size).toBe(3);
  for (const [a, b, bb] of shown) expect(bb.split(' ')[0]).toBe(MATCHUPS_BY_HAND[a][b]);
  await page.locator('#pairwise-panel').click({ position: { x: 30, y: 20 }, scroll: 'none' });
  await expect(page.locator('.stats-room[data-glide]')).toHaveCount(0);
  await expect(page.locator('#pairwise-card table tbody tr')).toHaveCount(9);
  await expect(page.locator('#pairwise-card li[data-pair]')).toHaveCount(0);
});
