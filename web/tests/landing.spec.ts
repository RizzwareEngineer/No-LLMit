import { readFileSync } from 'node:fs';
import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import type { GameStatePayload, TablePayload } from '../src/lib/contract';
import { ENGINE_URL } from './fixture/ports';
import { frameOf, rowOf } from './fixture/rows';
import { DEFAULT_TABLE, expectedTable, frozenSnapshot, readPnl, readTable, routeToFrozenEngine, statusRow } from './fixture/table';

const RUN_OUT = JSON.parse(readFileSync(path.join(__dirname, '..', 'public', 'why-hands.json'), 'utf8')).hands['71'] as TablePayload[];
const states = RUN_OUT.map(r => r.state);
const byBoard = (n: number) => states.find(s => s.communityCards.length === n && s.street !== 'complete')!;
const shove = states.find(s => s.players.some(p => p.winChance != null))!;
const before = states[states.indexOf(shove) - 1];
const complete = states.at(-1)!;

const seatsBySide = (page: Page) => page.locator('section[data-screen] [data-desk-table]').first().evaluate(table => {
  const edge = table.getBoundingClientRect(), near = (a: number, b: number) => Math.abs(a - b) <= 2;
  const sides: Record<'top' | 'left' | 'right' | 'bottom', [string, string, string][]> = { top: [], left: [], right: [], bottom: [] };
  const seats = [...table.querySelectorAll<HTMLElement>('[data-seat]')].map(s => ({ s, r: s.getBoundingClientRect() })).sort((a, b) => a.r.top - b.r.top || a.r.left - b.r.left);
  for (const { s, r } of seats) {
    const side = near(r.top, edge.top) ? 'top' : near(r.bottom, edge.bottom) ? 'bottom' : near(r.left, edge.left) ? 'left' : near(r.right, edge.right) ? 'right' : null;
    const name = s.querySelector('[data-lod-text] > [title]');
    if (side) sides[side].push([s.dataset.seat!, name?.getAttribute('title') ?? '', name?.firstChild?.nodeType === Node.TEXT_NODE ? name.firstChild.textContent ?? '' : '']);
  }
  return sides;
});

test('the landing is the 5/10 table at 200 BB drawn as the engine has it, each seat named in full on its side of the nine-seat table with the full name drawn where it fits at 1440 wide, stays at the top while Stats is built, and shows an all-in run-out with the engine\'s win chances until the hand ends, where the winning seat shows its win after a plus in the win colour', async ({ page }) => {
  const snapshot = await frozenSnapshot();
  const table = snapshot.tables[DEFAULT_TABLE];
  const client = await routeToFrozenEngine(page);
  await page.goto('/');
  await expect.poll(() => readTable(page)).toEqual(expectedTable(table));
  await expect.poll(() => seatsBySide(page)).toEqual({
    top: [['0', 'GPT-OSS 20B', 'GPT-OSS 20B'], ['1', 'Claude Haiku 5.5', 'Claude Haiku'], ['2', 'Gemma 3 12B', 'Gemma 3 12B']],
    left: [['8', 'Nemotron 3.5 Super', 'Nemotron Super'], ['7', 'Qwen 3.7 Flash', 'Qwen 3.7 Flash']],
    right: [['3', 'Llama 3.1 8B', 'Llama 3.1 8B'], ['4', 'Mistral Nemo', 'Mistral Nemo']],
    bottom: [['6', 'Phi-4', 'Phi-4'], ['5', 'DeepSeek V4 Flash', 'DeepSeek V4 Flash']],
  });
  await expect.poll(() => readPnl(page).then(p => [...p.names].sort())).toEqual(table.state.players.map(p => p.name).sort());
  await expect(statusRow(page)).toContainText('5/10');
  expect(await page.evaluate(() => window.scrollY)).toBe(0);
  await expect(page.locator('#race-panel')).toBeAttached({ timeout: 15_000 });
  expect(await page.evaluate(() => window.scrollY), 'building Stats early does not move the page').toBe(0);

  const desk = page.locator('section[data-screen] [data-desk-table]');
  const hand = 900000;
  const push = (state: GameStatePayload) => client.push(frameOf({ [DEFAULT_TABLE]: rowOf({ ...state, handNumber: hand, ...(state.street === 'complete' ? { nextHandAt: 8000 } : {}) }, { startingStack: table.startingStack }) }));
  const allIn = shove.players.flatMap((p, i) => (p.status === 'all-in' ? [i] : []));
  const inHand = shove.players.flatMap((p, i) => (p.winChance != null ? [i] : []));
  const want = (s: GameStatePayload) => Object.fromEntries(inHand.map(i => [String(i), `${s.players[i].winChance}%`]));
  const shown = async () => Object.fromEntries(await Promise.all(inHand.map(async i => [String(i), (await desk.locator(`[data-seat="${i}"] [data-chance]`).textContent()) ?? ''])));
  await page.evaluate(() => {
    const frames: { faces: (string | null)[]; chances: Record<string, string> }[] = [];
    const tick = () => {
      const table = [...document.querySelectorAll('section[data-screen] [data-desk-table]')].find(e => e.getBoundingClientRect().width > 0);
      if (table) frames.push({
        faces: [...table.querySelectorAll('[data-board-slot]')].map(s => s.getAttribute('data-face')),
        chances: Object.fromEntries([...table.querySelectorAll<HTMLElement>('[data-seat]')].flatMap(s => { const c = s.querySelector('[data-chance]'); return c ? [[s.dataset.seat!, c.textContent ?? '']] : []; })),
      });
      requestAnimationFrame(tick);
    };
    Object.assign(window, { __frames: frames });
    requestAnimationFrame(tick);
  });
  await push(before);
  for (const s of [shove, byBoard(3), byBoard(4), byBoard(5)]) {
    await push(s);
    await expect.poll(shown, { timeout: 5000 }).toEqual(want(s));
    for (const i of allIn) await expect(desk.locator(`[data-seat="${i}"] [data-all-in]`)).toBeVisible();
    await expect(desk.locator('[data-run-out]')).toBeVisible();
  }
  const frames = await page.evaluate(() => (window as unknown as { __frames: { faces: (string | null)[]; chances: Record<string, string> }[] }).__frames.slice());
  for (const f of frames) if (f.faces.some(x => x === 'down')) expect(Object.values(f.chances).every(v => !v.endsWith('%'))).toBe(true);
  await push(complete);
  const won = desk.locator('[data-seat="4"] span[data-chips="4621"]');
  await expect(won).toHaveText('+4,621');
  await expect(won).toHaveCSS('color', 'rgb(15, 123, 108)');
  await expect(desk.locator('[data-all-in]')).toHaveCount(0);
  await expect(desk.locator('[data-chance]')).toHaveCount(0);
  await expect(desk.locator('[data-run-out]')).toHaveCount(0);
});

const SLOW_LOGO = '/logos/claude.svg';
const restsOnStats = (page: Page) => page.evaluate(() => new Promise<boolean>(done => {
  const y = scrollY;
  setTimeout(() => done(scrollY === y && Math.abs(document.getElementById('stats')!.getBoundingClientRect().top) < 2), 300);
}));

test('a Stats click made before the page has finished loading is not undone when loading ends', async ({ page }) => {
  const snapshot = await frozenSnapshot();
  await routeToFrozenEngine(page);
  let release!: () => void;
  const held = new Promise<void>(r => { release = r; });
  await page.route(`**${SLOW_LOGO}`, async route => { await held; await route.continue(); });
  await page.addInitScript(src => { Object.assign(window, { slowLogo: Object.assign(new Image(), { src }) }); }, SLOW_LOGO);
  await page.goto('/', { waitUntil: 'domcontentloaded' });
  await expect.poll(() => readTable(page)).toEqual(expectedTable(snapshot.tables[DEFAULT_TABLE]));
  expect(await page.evaluate(() => document.readyState), 'the held logo keeps the load event back').not.toBe('complete');
  await page.getByRole('region', { name: 'Live table' }).getByRole('button', { name: 'Stats', exact: true }).click();
  await expect.poll(() => restsOnStats(page)).toBe(true);
  release();
  await page.waitForLoadState('load');
  await expect(page.locator('#stats'), 'the end of loading leaves the page on Stats').toBeInViewport({ ratio: 0.5 });
});

test('a Stats click made after Stats is drawn and before the first size change, with reduced motion requested, is not undone', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await routeToFrozenEngine(page);
  await page.addInitScript(() => {
    const order: string[] = [];
    Object.assign(window, { order });
    new MutationObserver((_, drawn) => {
      const room = document.querySelector('#race-panel')?.closest('.stats-room');
      if (!room) return;
      drawn.disconnect();
      new ResizeObserver((_, size) => { size.disconnect(); order.push('size change'); }).observe(room);
      order.push('drawn');
      document.querySelector<HTMLElement>('[data-stats-button]')!.click();
      order.push(Math.abs(document.getElementById('stats')!.getBoundingClientRect().top) < 2 ? 'on Stats' : 'not on Stats');
    }).observe(document, { subtree: true, childList: true });
  });
  await page.goto('/');
  await expect.poll(() => page.evaluate(() => (window as unknown as { order: string[] }).order)).toEqual(['drawn', 'on Stats', 'size change']);
  expect(await restsOnStats(page), 'the page rests on Stats').toBe(true);
});

const STATS_CODE = 'Stats replay';
const screensOf = (page: Page) => page.locator('.stats-room [data-screen], .stats-room #stats').evaluateAll(all => all.map(el => {
  const { top, height } = el.getBoundingClientRect();
  return { id: el.id, name: el.getAttribute('aria-label'), top: Math.round(top + scrollY), height: Math.round(height) };
}));

for (const [device, use, ids] of [
  ['computer', {}, ['stats', 'about']],
  ['phone', { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true }, ['race', 'stats', 'stats-table', 'pairwise', 'about']],
] as const) test.describe(`on the ${device}`, () => {
  test.use(use);

  test('Stats has the same screens in the same order, with the same names and places, while it loads and once it is there', async ({ page }) => {
    await routeToFrozenEngine(page);
    let release!: () => void;
    const held = new Promise<void>(r => { release = r; });
    await page.route(/\/_next\/static\/chunks\/[^?]+\.js(\?|$)/, async route => {
      const response = await route.fetch(), body = await response.text();
      if (body.includes(STATS_CODE)) await held;
      await route.fulfill({ response, body });
    });
    await page.goto('/', { waitUntil: 'domcontentloaded' });
    await expect.poll(async () => (await screensOf(page)).map(s => s.id)).toEqual(ids);
    await expect(page.locator('#race-panel')).toHaveCount(0);
    const loading = await screensOf(page);
    release();
    await expect(page.locator('#race-panel')).toHaveCount(1);
    expect(await screensOf(page)).toEqual(loading);
  });
});

test('with Stats not built yet, the first key acts even when it is the gesture that builds Stats: Escape on 5/10 opened by a ?t= link goes to All tables', async ({ page }) => {
  const snapshot = await frozenSnapshot();
  await routeToFrozenEngine(page);
  await page.addInitScript(() => { window.requestIdleCallback = () => 0; });
  let releaseStats!: () => void;
  const statsHeld = new Promise<void>(r => { releaseStats = r; });
  let statsAsked!: (url: string) => void;
  const statsUrl = new Promise<string>(r => { statsAsked = r; });
  await page.route(/\/_next\/static\/chunks\/[^?]+\.js(\?|$)/, async route => {
    const response = await route.fetch();
    const body = await response.text();
    if (body.includes(STATS_CODE)) { statsAsked(route.request().url()); await statsHeld; }
    await route.fulfill({ response, body });
  });
  let releaseUsage!: () => void;
  const usageHeld = new Promise<void>(r => { releaseUsage = r; });
  await page.route(`${ENGINE_URL}/api/usage`, async route => { await usageHeld; await route.fallback(); });
  await page.goto(`/?t=${DEFAULT_TABLE}`, { waitUntil: 'domcontentloaded' });
  await expect.poll(() => readTable(page)).toEqual(expectedTable(snapshot.tables[DEFAULT_TABLE]));
  await page.evaluate(url => {
    const script = [...document.scripts].find(s => s.src === url)!;
    Object.assign(window, { statsRan: new Promise<boolean>(done => script.addEventListener('load', () => done(true), { once: true })) });
  }, await statsUrl);
  releaseStats();
  await page.evaluate(() => (window as unknown as { statsRan: Promise<boolean> }).statsRan);
  await expect(page.locator('#race-panel'), 'Stats is not built before the key').toHaveCount(0);
  await page.evaluate(() => {
    const row = document.querySelector('section[data-screen] [data-status-row]')!;
    if (row.textContent?.includes('watching')) throw new Error('the usage figures were drawn before the key was ready');
    Object.assign(window, {
      pressed: new Promise<boolean>(done => {
        const mo = new MutationObserver(() => {
          if (!row.textContent?.includes('watching')) return;
          mo.disconnect();
          (document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
          done(true);
        });
        mo.observe(row, { subtree: true, childList: true, characterData: true });
      }),
    });
  });
  releaseUsage();
  await page.evaluate(() => (window as unknown as { pressed: Promise<boolean> }).pressed);
  await expect(page.getByRole('link', { name: /^Table / }), 'Escape, the first key, went to All tables').toHaveCount(Object.keys(snapshot.tables).length);
});

const MONITOR_W = 1512;
const ZOOMED_IN = [{ width: 1260, height: 630 }, { width: 1040, height: 520 }];
const SCREEN = 'section[data-screen][aria-label="Live table"]';

test('past the point where the table screen is fitted to the window, a browser zoom leaves the d-pad the same size on the monitor as the title beside it, and the d-pad stays centred in the header band left of the title', async ({ page }) => {
  const snapshot = await frozenSnapshot();
  await routeToFrozenEngine(page);
  await page.setViewportSize(ZOOMED_IN[0]);
  await page.goto('/');
  await expect.poll(() => readTable(page)).toEqual(expectedTable(snapshot.tables[DEFAULT_TABLE]));
  await expect(page.locator(`${SCREEN} [data-table-nav]`)).toBeVisible();
  const read = () => page.locator(SCREEN).evaluate(screen => {
    const box = (sel: string) => { const r = screen.querySelector(sel)!.getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width }; };
    return {
      zoom: Number((screen as HTMLElement).style.zoom || 1),
      dpad: box('[role="group"][aria-label="Neighbour tables"]'),
      nav: box('[data-table-nav]'),
      wordmark: box('[data-wordmark]'),
      title: box('[data-head-title] > :nth-child(2)'),
      head: box('[data-head-title]'),
      status: box('[data-head-title] + div'),
    };
  });
  const onMonitor = (width: number, i: number) => width * (MONITOR_W / ZOOMED_IN[i].width);
  const big = await read();
  expect(big.zoom, 'the screen is scaled down at the larger window').toBeLessThan(1);
  await page.setViewportSize(ZOOMED_IN[1]);
  await expect.poll(() => read().then(m => m.zoom)).toBeLessThan(big.zoom);
  const small = await read();
  expect(Math.abs(onMonitor(small.wordmark.width, 1) - onMonitor(big.wordmark.width, 0)), 'the title keeps its size on the monitor').toBeLessThanOrEqual(2);
  expect(Math.abs(onMonitor(small.dpad.width, 1) - onMonitor(big.dpad.width, 0)), 'the d-pad keeps its size on the monitor').toBeLessThanOrEqual(2);
  expect(Math.abs((small.dpad.top + small.dpad.bottom) / 2 - (small.head.top + small.status.bottom) / 2), 'the d-pad is centred in the header band').toBeLessThanOrEqual(1);
  expect(small.nav.right, 'the d-pad and its label stay left of the title').toBeLessThan(small.title.left);
});
