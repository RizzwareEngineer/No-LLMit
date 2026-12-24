import { expect, test } from '@playwright/test';
import type { UsagePayload } from '../src/lib/contract';
import { STAGE } from '../src/lib/stageFit';
import { CARD, SEAT } from '../src/lib/tableSizes';
import { ENGINE_URL } from './fixture/ports';
import { handNumber, routeToFrozenEngine, sizesOf, statusRow } from './fixture/table';

test('a hand plays to its end, its win is shown, and the next hand begins', async ({ page }) => {
  await page.addInitScript(() => {
    const seen: { hand: number; win: boolean }[] = [];
    Object.assign(window, { __hands: seen });
    const look = () => {
      const hand = Number(document.querySelector('[data-box="hand-no"]')?.textContent?.replace(/\D/g, '') || 0);
      const screen = document.querySelector('section[data-screen]');
      const win = !!screen && [...screen.querySelectorAll('[data-pot] [data-chips], [data-seat] [data-chips]')].some(e => (e.textContent ?? '').trim().startsWith('+'));
      const last = seen.at(-1);
      if (hand && (!last || last.hand !== hand || (win && !last.win))) seen.push({ hand, win });
    };
    new MutationObserver(look).observe(document, { childList: true, subtree: true, characterData: true });
  });
  await page.goto('/');
  const first = await expect.poll(() => handNumber(page)).toBeGreaterThan(0).then(() => handNumber(page));
  const seen = () => page.evaluate(() => (window as unknown as { __hands: { hand: number; win: boolean }[] }).__hands);
  await expect.poll(async () => (await seen()).some(s => s.hand >= first && s.win), { timeout: 25_000 }).toBe(true);
  const hands = await seen();
  const won = hands.find(s => s.hand >= first && s.win)!;
  await expect.poll(() => handNumber(page), { timeout: 25_000 }).toBeGreaterThan(won.hand);
  const watching = Number(/(\d+) watching/.exec(await statusRow(page).innerText())?.[1] ?? -1);
  expect(watching).toBeGreaterThanOrEqual(1);
  expect(hands.map(s => s.hand).every((h, i, all) => i === 0 || h >= all[i - 1])).toBe(true);
});

test('the seats, the cards and the stage are drawn at the sizes that fit the stage into the window', async ({ page }) => {
  await routeToFrozenEngine(page);
  await page.goto('/');
  const table = 'section[data-screen] [data-desk-table]';
  await expect.poll(() => sizesOf(page, `${table} [data-hole] [role=img]`)).toEqual([`${CARD.desk.w}x${CARD.desk.h}`]);
  expect(await sizesOf(page, `${table} td:not([colspan])`)).toEqual([`${SEAT.w}x${SEAT.h}`]);
  expect(await sizesOf(page, 'section[data-screen] .stage-zoom')).toEqual([`${STAGE.w}x${STAGE.h}`]);
});

test('the status row shows exactly the watcher count the engine reports, zero included, and a new count after the page fetches usage again', async ({ page }) => {
  let spectators = 0;
  await page.route(`${ENGINE_URL}/api/usage`, async route => {
    const response = await route.fetch();
    const usage = (await response.json()) as UsagePayload;
    await route.fulfill({ response, json: { ...usage, table: { ...usage.table, spectators } } });
  });
  await page.goto('/');
  await expect(statusRow(page)).toContainText('· 0 watching');
  spectators = 37;
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await expect(statusRow(page)).toContainText('· 37 watching');
});
