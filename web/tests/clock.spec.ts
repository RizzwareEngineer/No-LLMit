import { expect, test, type Page } from '@playwright/test';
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
