import { type Page, expect, test } from '@playwright/test';
import { applyTables, clockMs, type Tables } from '../src/lib/stream';
import type { StreamFrame, TablePayload, UsagePayload } from '../src/lib/contract';
import { ENGINE_URL } from './fixture/ports';
import { DEFAULT_TABLE, type FrozenClient, chips, expectedTable, finishedHand, frozenAction, frozenSnapshot, liveFrames, readTable, routeToFrozenEngine, statusRow } from './fixture/table';

async function comesBackTo(page: Page, client: FrozenClient, first: StreamFrame) {
  await client.offline(true);
  await expect.poll(async () => { await page.clock.runFor(1000); return statusRow(page).innerText(); }).toContain('Offline');
  await client.first(first);
  await client.offline(false);
  await expect.poll(async () => { await page.clock.runFor(250); return statusRow(page).innerText(); }, { timeout: 20_000, intervals: [50] }).toContain('Live');
}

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
  const turn = { ...row.turn!, turn: row.turn!.turn + 1, budgetMs: 100_000, startedAt: now + 8000 };
  await comesBackTo(page, client, { now: now + 38_000, all: true, tables: { ...tables, [DEFAULT_TABLE]: { ...row, turn } } });
  await expect.poll(() => number(seconds.innerText()), 'the clock of the turn that began while the viewer was away').toBeGreaterThan(60);
  expect(await number(seconds.innerText()), '30 s of the 100 s have run').toBeLessThanOrEqual(70);
  await comesBackTo(page, client, { now: now + 90_000, all: true, tables: { ...tables, [DEFAULT_TABLE]: { ...row, turn: null, state: finishedHand(row.state, now + 80_000) } } });
  await expect(countdown).toBeVisible();
  const wait = await number(countdown.innerText());
  expect(wait, '10 s of the 30 s have run').toBeLessThanOrEqual(20);
  expect(wait).toBeGreaterThan(10);
});

test('chips that moved while a viewer was away do not fly when the viewer is back, and the next ones do', async ({ page }) => {
  const { now, tables } = await frozenSnapshot(), row = tables[DEFAULT_TABLE];
  const bets = (seat: number, state: TablePayload['state']) => ({
    ...state,
    players: state.players.map((p, i) => (i === seat ? { ...p, stack: p.stack - 10, currentBet: p.currentBet + 10 } : p)),
  });
  const watched = bets(0, row.state), missed = bets(1, watched), next = bets(2, missed);
  const frame = (at: number, state: TablePayload['state']) => ({ now: now + at, tables: { [DEFAULT_TABLE]: { ...row, state } } });
  const client = await routeToFrozenEngine(page);
  await page.addInitScript(() => {
    const seen = window as unknown as { flights: number };
    seen.flights = 0;
    new MutationObserver(changes => {
      for (const { addedNodes } of changes) for (const node of addedNodes) if (node instanceof HTMLElement && node.dataset.flight) seen.flights++;
    }).observe(document, { childList: true, subtree: true });
  });
  const flightsOnceDrawn = async ({ players }: TablePayload['state']) => {
    await expect.poll(async () => (await readTable(page)).seats.map(s => s.stack)).toEqual(players.map(p => chips(p.stack)));
    return page.evaluate(() => new Promise<number>(done => {
      setTimeout(() => requestAnimationFrame(() => done((window as unknown as { flights: number }).flights)), 200);
    }));
  };
  await page.goto('/');
  await flightsOnceDrawn(row.state);
  await client.push(frame(1000, watched));
  const before = await flightsOnceDrawn(watched);
  await client.first({ now: now + 2000, all: true, tables: { ...tables, ...frame(2000, missed).tables } });
  await client.offline(true);
  await client.offline(false);
  expect(await flightsOnceDrawn(missed), 'flights for the bet that was missed').toBe(before);
  await client.push(frame(3000, next));
  expect(await flightsOnceDrawn(next), 'flights for the next bet').toBe(before + 1);
});

test('the recorded frame has every table that is on in the first turn of its first hand with no move yet, and the recorded move belongs to that turn', async () => {
  const { tables } = await frozenSnapshot(), { turn } = (await frozenAction()).tables[DEFAULT_TABLE];
  const usage = await (await fetch(`${ENGINE_URL}/api/usage`)).json() as UsagePayload;
  const on = Object.keys(usage.tables).filter(key => !usage.tables[key].off);
  expect(on).toContain(DEFAULT_TABLE);
  expect(on.map(key => [key, tables[key].state.handNumber, tables[key].turn?.turn, tables[key].turn?.move])).toEqual(on.map(key => [key, 1, 1, undefined]));
  const { startedAt, playerName } = tables[DEFAULT_TABLE].turn!;
  expect(turn).toMatchObject({ turn: 1, startedAt, playerName, move: { status: 'ok' } });
  expect(turn!.applied).toBeUndefined();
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
