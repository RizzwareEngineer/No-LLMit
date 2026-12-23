import { expect, test, type Page } from '@playwright/test';
import type { TableUsage, UsagePayload } from '../src/lib/contract';
import { ENGINE_URL } from './fixture/ports';
import { frameOf, moveOf } from './fixture/rows';
import { DEFAULT_TABLE, type Snapshot, frozenSnapshot, routeToFrozenEngine, statusRow } from './fixture/table';

const seconds = (page: Page) => page.locator('.stage-zoom [data-reasoning]').getByText(/^\d+s$/);

function thinking({ tables }: Snapshot, turn: number, budgetMs: number, movedAt?: number) {
  const row = tables[DEFAULT_TABLE], { playerIdx, playerName } = row.turn!;
  const move = movedAt === undefined ? null : moveOf('CALL', 10, 'Odds.', { at: movedAt });
  return frameOf({ [DEFAULT_TABLE]: { ...row, turn: { turn, playerIdx, playerName, budgetMs, startedAt: 0, move } } }, movedAt ?? 0);
}

function postTaskOnPageClock() {
  const postTask = (cb: () => void, { delay, signal }: { delay: number; signal: AbortSignal }) => new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => { cb(); resolve(); }, delay);
    signal.addEventListener('abort', () => { clearTimeout(timer); reject(signal.reason); });
  });
  Object.defineProperty(window, 'scheduler', { value: { postTask } });
}

function noScheduler() {
  Object.defineProperty(window, 'scheduler', { value: undefined });
}

for (const [name, scheduler] of [['with scheduler.postTask', postTaskOnPageClock], ['without scheduler.postTask', noScheduler]] as const) {
  test(`${name} the shot clock goes down by one as each second ends, and stops at 0`, async ({ page }) => {
    const client = await routeToFrozenEngine(page);
    await page.clock.install();
    await page.addInitScript(scheduler);
    await page.goto('/');
    await expect(statusRow(page)).toContainText('Live');
    await page.clock.pauseAt(Date.now() + 60_000);
    await client.push(thinking(await frozenSnapshot(), 100000, 3000));
    await expect.poll(async () => { await page.clock.runFor(16); return seconds(page).innerText(); }).toBe('3s');
    for (const left of ['2s', '1s', '0s']) {
      await page.clock.runFor(1000);
      await expect(seconds(page)).toHaveText(left);
    }
    await page.clock.runFor(5000);
    await expect(seconds(page)).toHaveText('0s');
  });
}

test('a stopped shot clock keeps its number, and a new turn starts a new one', async ({ page }) => {
  const errors: Error[] = [];
  page.on('pageerror', e => errors.push(e));
  const client = await routeToFrozenEngine(page);
  await page.goto('/');
  await expect(statusRow(page)).toContainText('Live');
  const snapshot = await frozenSnapshot();
  await client.push(thinking(snapshot, 100000, 500_000));
  await expect(seconds(page)).toHaveText(/^4\d\ds$/);
  await client.push(thinking(snapshot, 100000, 500_000, 3000));
  await expect(page.locator('.stage-zoom [data-reasoning]').getByText('Reasoning', { exact: true })).toBeVisible();
  const held = await seconds(page).innerText();
  await page.waitForTimeout(2100);
  await expect(seconds(page)).toHaveText(held);
  await client.push(thinking(snapshot, 100002, 900_000));
  await expect(seconds(page)).toHaveText(/^8\d\ds$/);
  expect(errors).toEqual([]);
});

test("the session bar is the share of today's opening hours that has passed, is empty or full for a visitor whose clock is outside them, and is hidden on a closed table and without the two moments", async ({ page }) => {
  const now = Date.parse('2026-11-13T12:00:00Z');
  const hour = 3_600_000;
  const half: Partial<TableUsage> = { open: true, opensAt: now - 3 * hour, closesAt: now + 3 * hour };
  let table: object = half;
  await page.route(`${ENGINE_URL}/api/usage`, async route => {
    const response = await route.fetch();
    const usage = (await response.json()) as UsagePayload;
    const { callsToday, dailyCallCap, spectators } = usage.table;
    await route.fulfill({ response, json: { ...usage, table: { callsToday, dailyCallCap, spectators, ...table } } });
  });
  const answer = async (next: object) => {
    table = next;
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  };
  await page.clock.setFixedTime(now);
  await page.goto('/');
  const bar = page.locator('[role="progressbar"][aria-label="Today\'s session"]');
  await expect(bar).toBeVisible();
  await expect(bar).toHaveAttribute('aria-valuenow', '50');
  await expect(bar.locator('div')).toHaveAttribute('style', /scaleX\(0\.5\)/);
  const closes = await page.evaluate(at => new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' }).format(at), now + 3 * hour);
  await expect(page.getByText(`Today's session · closes ${closes}`)).toBeVisible();
  for (const [moments, share] of [[{ opensAt: now + hour, closesAt: now + 2 * hour }, '0'], [{ opensAt: now - 2 * hour, closesAt: now - hour }, '100']] as const) {
    await answer({ ...half, ...moments });
    await expect(bar).toHaveAttribute('aria-valuenow', share);
    await expect(bar).toBeVisible();
  }
  await answer(half);
  await expect(bar).toHaveAttribute('aria-valuenow', '50');
  for (const [name, hidden] of [
    ['a closed table', { ...half, open: false }],
    ['no moments', { open: true }],
    ['the hours an older engine sends', { open: true, openHour: 0, closeHour: 24, timezone: 'UTC' }],
  ] as const) {
    await answer(hidden);
    await expect(bar, name).toBeHidden();
    await answer(half);
    await expect(bar, name).toBeVisible();
  }
});
