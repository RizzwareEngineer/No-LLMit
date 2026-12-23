import { expect, test, type Page } from '@playwright/test';
import type { StreamFrame } from '../src/lib/contract';
import { DEFAULT_TABLE, frozenAction, routeToFrozenEngine, statusRow } from './fixture/table';

const seconds = (page: Page) => page.locator('.stage-zoom [data-reasoning]').getByText(/^\d+s$/);

function thinking({ payload }: StreamFrame, seq: number, budgetMs: number): StreamFrame {
  const { playerIdx, playerName } = payload as { playerIdx: number; playerName: string };
  return { seq, table: DEFAULT_TABLE, type: 'llm_thinking', payload: { turn: seq, playerIdx, playerName, budgetMs, elapsedMs: 0 } };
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
    await client.push(thinking(await frozenAction(), 100000, 3000));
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
  const action = await frozenAction();
  const turn = thinking(action, 100000, 500_000);
  await client.push(turn);
  await expect(seconds(page)).toHaveText(/^4\d\ds$/);
  await client.push({ ...action, seq: 100001, payload: { ...action.payload as object, turn: 100000 } } as StreamFrame);
  await expect(page.locator('.stage-zoom [data-reasoning]').getByText('Reasoning', { exact: true })).toBeVisible();
  const held = await seconds(page).innerText();
  await page.waitForTimeout(2100);
  await expect(seconds(page)).toHaveText(held);
  await client.push(thinking(action, 100002, 900_000));
  await expect(seconds(page)).toHaveText(/^8\d\ds$/);
  expect(errors).toEqual([]);
});
