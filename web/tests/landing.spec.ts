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
