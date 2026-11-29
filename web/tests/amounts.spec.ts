import { expect, test } from '@playwright/test';
import { DEFAULT_TABLE, frozenSnapshot, readTable, routeToFrozenEngine } from './fixture/table';

const inBigBlinds = (chips: number, bigBlind: number) => {
  const bb = chips / bigBlind;
  return `${bb.toLocaleString('en-US', { maximumFractionDigits: Math.abs(bb) < 100 ? 1 : 0 })} BB`;
};

test('the BB switch shows every stack in big blinds and Chips switches back', async ({ page }) => {
  const table = (await frozenSnapshot()).tables[DEFAULT_TABLE];
  const bigBlind = table.state.stakes.bigBlind;
  await routeToFrozenEngine(page);
  await page.goto('/');
  await expect.poll(() => readTable(page).then(t => t.seats.map(s => s.stack))).toEqual(table.state.players.map(p => p.stack.toLocaleString('en-US')));
  await page.getByRole('button', { name: 'BB', exact: true }).click();
  await expect.poll(() => readTable(page).then(t => t.seats.map(s => s.stack))).toEqual(table.state.players.map(p => inBigBlinds(p.stack, bigBlind)));
  await page.getByRole('button', { name: 'Chips', exact: true }).click();
  await expect.poll(() => readTable(page).then(t => t.seats.map(s => s.stack))).toEqual(table.state.players.map(p => p.stack.toLocaleString('en-US')));
});
