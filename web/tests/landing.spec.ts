import { readFileSync } from 'node:fs';
import path from 'node:path';
import { expect, test } from '@playwright/test';
import type { GameStatePayload, StreamFrame } from '../src/lib/contract';
import { DEFAULT_TABLE, expectedTable, frozenSnapshot, readPnl, readTable, routeToFrozenEngine, statusRow } from './fixture/table';

const RUN_OUT = JSON.parse(readFileSync(path.join(__dirname, '..', 'public', 'why', 'hand-71.json'), 'utf8')) as { frames: StreamFrame[] };
const states = RUN_OUT.frames.filter(f => f.type === 'game_state').map(f => f.payload as GameStatePayload);
const byBoard = (n: number) => states.find(s => s.communityCards.length === n && s.street !== 'complete')!;
const shove = states.find(s => s.players.some(p => p.winChance != null))!;
const before = states[states.indexOf(shove) - 1];
const complete = states.at(-1)!;

test('the landing is the 5/10 table at 200 BB drawn as the engine has it, stays at the top while Stats is built, and shows an all-in run-out with the engine\'s win chances until the hand ends', async ({ page }) => {
  const snapshot = await frozenSnapshot();
  const table = snapshot.tables[DEFAULT_TABLE];
  const client = await routeToFrozenEngine(page);
  await page.goto('/');
  await expect.poll(() => readTable(page)).toEqual(expectedTable(table));
  await expect.poll(() => readPnl(page).then(p => [...p.names].sort())).toEqual(table.state.players.map(p => p.name).sort());
  await expect(statusRow(page)).toContainText('5/10');
  expect(await page.evaluate(() => window.scrollY)).toBe(0);
  await expect(page.locator('#race-panel')).toBeAttached({ timeout: 15_000 });
  expect(await page.evaluate(() => window.scrollY), 'building Stats early does not move the page').toBe(0);

  const desk = page.locator('section[data-screen] [data-desk-table]');
  const hand = 900000;
  let seq = 500000;
  const push = (state: GameStatePayload) => client.push({ seq: seq++, table: DEFAULT_TABLE, type: 'game_state', payload: { ...state, handNumber: hand, nextHandInMs: state.street === 'complete' ? 8000 : 0 } });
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
  await client.push({ seq: seq++, table: DEFAULT_TABLE, type: 'hand_start', payload: { handNumber: hand } });
  await push(before);
  await push({ ...shove, players: shove.players.map(p => ({ ...p, winChance: undefined })) });
  for (const i of allIn) await expect(desk.locator(`[data-seat="${i}"] [data-all-in]`)).toBeVisible();
  await expect(desk.locator('[data-run-out]')).toBeVisible();
  await expect.poll(shown).toEqual(Object.fromEntries(inHand.map(i => [String(i), '—'])));
  for (const s of [shove, byBoard(3), byBoard(4), byBoard(5)]) {
    await push(s);
    await expect.poll(shown, { timeout: 5000 }).toEqual(want(s));
    for (const i of allIn) await expect(desk.locator(`[data-seat="${i}"] [data-all-in]`)).toBeVisible();
  }
  const frames = await page.evaluate(() => (window as unknown as { __frames: { faces: (string | null)[]; chances: Record<string, string> }[] }).__frames.slice());
  for (const f of frames) if (f.faces.some(x => x === 'down')) expect(Object.values(f.chances).every(v => !v.endsWith('%'))).toBe(true);
  await push(complete);
  await expect(desk.locator('[data-all-in]')).toHaveCount(0);
  await expect(desk.locator('[data-chance]')).toHaveCount(0);
  await expect(desk.locator('[data-run-out]')).toHaveCount(0);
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
