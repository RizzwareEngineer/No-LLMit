import { expect, test, type Page } from '@playwright/test';
import { DEFAULT_TABLE, type DrawnTable, expectedTable, frozenSnapshot, readPnl, readTable, routeToFrozenEngine } from './fixture/table';

const inBigBlinds = (chips: string, bigBlind: number) => {
  const bb = Number(chips.replace(/[^\d.-]/g, '')) / bigBlind;
  return `${bb.toLocaleString('en-US', { maximumFractionDigits: Math.abs(bb) < 100 ? 1 : 0 })} BB`;
};

const everything = async (page: Page) => ({ table: await readTable(page), pnl: await readPnl(page), url: page.url() });

const asBigBlinds = (t: DrawnTable, bigBlind: number): DrawnTable => ({
  ...t,
  seats: t.seats.map(s => ({ ...s, stack: s.stack === null ? null : inBigBlinds(s.stack, bigBlind) })),
  pot: t.pot === null ? null : inBigBlinds(t.pot, bigBlind),
  bets: Object.fromEntries(Object.entries(t.bets).map(([seat, bet]) => [seat, inBigBlinds(bet, bigBlind)])),
});

test('the BB switch rewrites every amount on the table screen in big blinds and nothing else, keeps the choice on a reload, and Chips switches back', async ({ page }) => {
  const table = (await frozenSnapshot()).tables[DEFAULT_TABLE];
  const bigBlind = table.state.stakes.bigBlind;
  await routeToFrozenEngine(page);
  await page.goto('/');
  await expect.poll(() => readTable(page)).toEqual(expectedTable(table));
  await expect.poll(() => readPnl(page).then(p => p.amounts.length)).toBe(table.state.players.length);
  const inChips = await everything(page);
  const want = {
    table: asBigBlinds(inChips.table, bigBlind),
    pnl: { names: inChips.pnl.names, amounts: inChips.pnl.amounts.map(a => inBigBlinds(a, bigBlind).replace(/ BB$/, '')) },
    url: inChips.url,
  };
  await page.getByRole('button', { name: 'BB', exact: true }).click();
  await expect(page.getByRole('button', { name: 'BB', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect.poll(() => everything(page)).toEqual(want);
  await page.reload();
  await expect.poll(() => everything(page)).toEqual(want);
  await page.getByRole('button', { name: 'Chips', exact: true }).click();
  await expect.poll(() => everything(page)).toEqual(inChips);
});
