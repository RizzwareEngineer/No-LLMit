import { expect, test } from '@playwright/test';
import { handNumber, motionCount, recordMotion, statusRow } from './fixture/table';

test('a hand plays to its end, its win is shown, and the next hand begins with a deal', async ({ page }) => {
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
  await recordMotion(page);
  await page.goto('/');
  const first = await expect.poll(() => handNumber(page)).toBeGreaterThan(0).then(() => handNumber(page));
  const seen = () => page.evaluate(() => (window as unknown as { __hands: { hand: number; win: boolean }[] }).__hands);
  await expect.poll(async () => (await seen()).some(s => s.hand >= first && s.win), { timeout: 25_000 }).toBe(true);
  const hands = await seen();
  const won = hands.find(s => s.hand >= first && s.win)!;
  await expect.poll(() => handNumber(page), { timeout: 25_000 }).toBeGreaterThan(won.hand);
  expect(await motionCount(page)).toBeGreaterThan(0);
  const watching = Number(/(\d+) watching/.exec(await statusRow(page).innerText())?.[1] ?? -1);
  expect(watching).toBeGreaterThanOrEqual(1);
  expect(hands.map(s => s.hand).every((h, i, all) => i === 0 || h >= all[i - 1])).toBe(true);
});
