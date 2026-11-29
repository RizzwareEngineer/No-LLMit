import { expect, test, type Page } from '@playwright/test';
import type { TableNoticePayload } from '../src/lib/contract';
import { DEFAULT_TABLE, engineSnapshot, frozenAction, routeToClosedEngine, routeToFrozenEngine, statusRow } from './fixture/table';
import { CLOSED_ENGINE_URL, STATS_ENGINE_URL } from './fixture/ports';

const felt = (page: Page) => page.locator('section[data-screen] [data-felt] [role=status]').first();

test('a table closed for the day says so on the felt, when it reopens in the viewer\'s time and how long that is, with no next-hand countdown', async ({ page }) => {
  await expect.poll(async () => Object.values((await engineSnapshot(CLOSED_ENGINE_URL)).tables)[0]?.notice?.kind ?? '').toBe('closed');
  const notice = Object.values((await engineSnapshot(CLOSED_ENGINE_URL)).tables)[0].notice!;
  await routeToClosedEngine(page);
  await page.goto('/');
  await expect(felt(page)).toContainText('Table closed.');
  const reopens = new Date(notice.reopensAt!);
  const local = await page.evaluate(iso => new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' }).format(new Date(iso)), notice.reopensAt!);
  expect(reopens.getTime()).toBeGreaterThan(Date.now());
  await expect(felt(page)).toContainText(new RegExp(`Reopens at ${local.replace(/\s/g, '\\s')} your time \\(in \\d`));
  await expect(statusRow(page)).toContainText('Closed');
  await expect(page.getByText(/Next hand in/)).toHaveCount(0);
});

test('the daily cap notice the engine sends shows on the felt and goes when the table runs again, and a move with no reason still shows and is announced', async ({ page }) => {
  await expect.poll(async () => Object.values((await engineSnapshot(STATS_ENGINE_URL)).tables).find(t => t.notice?.kind === 'cap')?.notice?.kind ?? '', { timeout: 20_000 }).toBe('cap');
  const notice = Object.values((await engineSnapshot(STATS_ENGINE_URL)).tables).find(t => t.notice?.kind === 'cap')!.notice!;
  const client = await routeToFrozenEngine(page);
  await page.goto('/');
  await expect(statusRow(page)).toContainText('Live');
  await expect(felt(page)).toHaveCount(0);
  expect(await client.push({ seq: 100000, table: DEFAULT_TABLE, type: 'table_notice', payload: notice })).toBe(1);
  await expect(felt(page)).toContainText(notice.message);
  await expect(statusRow(page)).toContainText('Paused');
  const cleared: TableNoticePayload = { kind: '', message: '' };
  await client.push({ seq: 100001, table: DEFAULT_TABLE, type: 'table_notice', payload: cleared });
  await expect(felt(page)).toHaveCount(0);
  await expect(statusRow(page)).toContainText('Live');
  const action = await frozenAction();
  const move = action.payload as { playerName: string; action: string; amount: number };
  const said = `${move.playerName}: ${move.action.toLowerCase().replace('_', '-')}${move.amount > 0 ? ` ${move.amount.toLocaleString('en-US')}` : ''}.`;
  await client.push({ ...action, seq: 100002, payload: { ...move, reason: '' } });
  await expect(page.locator('section[data-screen] [aria-live="polite"]').filter({ hasText: said }).first()).toHaveText(said);
});
