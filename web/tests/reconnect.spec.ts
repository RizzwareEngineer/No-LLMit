import { expect, test } from '@playwright/test';
import { applyTables, clockMs, type Tables } from '../src/lib/stream';
import type { StreamFrame } from '../src/lib/contract';
import { ENGINE_URL } from './fixture/ports';
import { DEFAULT_TABLE, expectedTable, finishedHand, frozenSnapshot, liveFrames, readTable, routeToFrozenEngine, statusRow } from './fixture/table';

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

test('a viewer who drops and comes back in the middle of a turn sees the time that is really left, and then the real countdown to the next hand', async ({ page }) => {
  const snapshot = await frozenSnapshot(), { now, tables } = snapshot, row = tables[DEFAULT_TABLE];
  const seconds = page.locator('.stage-zoom [data-reasoning]').getByText(/^\d+s$/);
  const countdown = page.locator('section[data-screen]').getByText(/Next hand in/).first();
  const number = async (text: Promise<string>) => Number(/(\d+)\s*s?$/.exec(await text)?.[1]);
  const client = await routeToFrozenEngine(page);
  await page.clock.install();
  await page.goto('/');
  await expect(statusRow(page)).toContainText('Live');
  const comesBackTo = async (first: StreamFrame) => {
    await client.offline(true);
    await expect.poll(async () => { await page.clock.runFor(1000); return statusRow(page).innerText(); }).toContain('Offline');
    await client.first(first);
    await client.offline(false);
    await expect.poll(async () => { await page.clock.runFor(250); return statusRow(page).innerText(); }, { timeout: 20_000, intervals: [50] }).toContain('Live');
  };
  const turn = { ...row.turn!, turn: row.turn!.turn + 1, budgetMs: 100_000, startedAt: now + 8000 };
  await comesBackTo({ now: now + 38_000, all: true, tables: { ...tables, [DEFAULT_TABLE]: { ...row, turn } } });
  await expect(seconds).toBeVisible();
  const left = await number(seconds.innerText());
  expect(left, '30 s of the 100 s have run').toBeLessThanOrEqual(70);
  expect(left).toBeGreaterThan(60);
  await comesBackTo({ now: now + 90_000, all: true, tables: { ...tables, [DEFAULT_TABLE]: { ...row, turn: null, state: finishedHand(row.state, now + 80_000) } } });
  await expect(countdown).toBeVisible();
  const wait = await number(countdown.innerText());
  expect(wait, '10 s of the 30 s have run').toBeLessThanOrEqual(20);
  expect(wait).toBeGreaterThan(10);
});

test('a run of the engine read with gaps ends in the same view as the whole run at every moment that both have seen, the clock included', async () => {
  const frames: StreamFrame[] = [], hands = new Set<number>();
  for await (const frame of liveFrames(ENGINE_URL)) {
    const row = frame.tables?.[DEFAULT_TABLE];
    if (!row) continue;
    frames.push(frame);
    hands.add(row.state.handNumber);
    if (hands.size > 3) break;
  }
  expect(frames.length).toBeGreaterThan(60);
  const view = (tables: Tables) => JSON.stringify(tables[DEFAULT_TABLE], (key, value) => (key === 'id' ? 0 : value));
  const left = (tables: Tables, at: number) => { const { clock } = tables[DEFAULT_TABLE]; return clock && clockMs(clock, at); };
  let seed = 7;
  const random = () => (seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31;
  const gaps: ((i: number) => boolean)[] = [i => i % 3 === 0, ...Array.from({ length: 20 }, (_, n) => () => random() < 0.1 + n / 25)];
  const visitorsClock = 5 * 3_600_000;
  for (const [n, seen] of gaps.entries()) {
    let whole: Tables = {}, gappy: Tables = {};
    for (const [i, frame] of frames.entries()) {
      const at = frame.now + visitorsClock;
      whole = applyTables(whole, frame, at);
      if (!seen(i)) continue;
      gappy = applyTables(gappy, frame, at);
      expect(view(gappy), `gaps ${n}, update ${i}`).toBe(view(whole));
      expect(left(gappy, at + 700)).toBe(left(whole, at + 700));
    }
  }
});
