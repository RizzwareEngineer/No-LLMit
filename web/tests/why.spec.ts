import { readFileSync } from 'node:fs';
import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { openAboutTab, routeToStatsEngine } from './fixture/table';
import { featuredOf, resultLine, sourceLine, stopOf, whyBeats, type WhyDecision, type WhyHand, type WhyIndexEntry } from '../src/lib/whyReplay';

const PUBLIC = path.join(__dirname, '..', 'public', 'why');
const INDEX = (JSON.parse(readFileSync(path.join(PUBLIC, 'index.json'), 'utf8')) as WhyIndexEntry[]).filter(e => e.file);
const HANDS = INDEX.map(e => JSON.parse(readFileSync(path.join(PUBLIC, e.file!), 'utf8')) as WhyHand);
const quoted = (s: string) => `“${s}”`;

const replay = (page: Page) => page.locator('[data-why-replay]');
const beat = (page: Page) => replay(page).getAttribute('data-beat').then(Number);
const panel = (page: Page) => page.locator('[data-why-panel]');
const deskBox = (page: Page) => panel(page).locator('[data-reasoning-panel]');
const deskReason = (page: Page) => deskBox(page).locator('[data-reason]');
const toTick = (page: Page, n: number) => page.locator(`[data-why-scrubber] [data-why-tick="${n}"]`).click();

async function expectActor(page: Page, d: WhyDecision) {
  await expect(panel(page)).toHaveAttribute('data-actor-name', d.player);
  await expect(deskBox(page).locator('[data-actor]')).toHaveText(d.player);
  if (d.reason) await expect(deskReason(page)).toHaveText(d.featured ? quoted(d.reason) : d.reason);
  else await expect(deskReason(page)).toHaveCount(0);
}

async function expectMoment(page: Page, h: WhyHand) {
  const d = featuredOf(h);
  await expect(replay(page)).toHaveAttribute('data-hand', String(h.handNumber));
  await expect(replay(page)).toHaveAttribute('data-beat', String(stopOf(whyBeats(h))));
  await expect(page.locator('[data-why-source]')).toHaveText(sourceLine(h));
  await expect(panel(page)).toHaveAttribute('data-actor-name', d.player);
  if (await deskBox(page).count()) await expectActor(page, d);
  await expect(page.locator(`[data-why-badge="${d.seat}"]`)).toBeVisible();
  await expect(page.locator('[data-why-badge]')).toHaveCount(1);
}

async function toMoment(page: Page, h: WhyHand) {
  await page.locator('[data-why-scrubber] [data-why-tick][data-featured]').click();
  await expectMoment(page, h);
}

const setHidden = (page: Page, hidden: boolean) => page.evaluate(h => {
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => (h ? 'hidden' : 'visible') });
  document.dispatchEvent(new Event('visibilitychange'));
}, hidden);

test('opening Why holds the first move until the seat lift lands and jumps to the bad move with its reason, a chip switches the hand, Play runs on to the result, and the replay pauses while another About view is shown or the tab is hidden', async ({ page }) => {
  test.setTimeout(90_000);
  const h = HANDS[2], bad = featuredOf(h);
  await routeToStatsEngine(page);
  await openAboutTab(page, 'Why');
  await expect(page.locator('[data-why-frame] [data-live-table]')).toBeVisible();
  await expect(page.locator('[data-why-frame] [data-desk-table]')).toBeVisible();
  await expect(panel(page)).toBeVisible();
  await expect(replay(page)).toHaveAttribute('data-lift', 'on');
  expect(await beat(page)).toBe(0);
  await expect(replay(page)).toHaveAttribute('data-lift', 'done', { timeout: 10_000 });
  expect(await beat(page)).toBe(0);
  await toMoment(page, HANDS[0]);
  await expect(replay(page)).not.toHaveAttribute('data-playing');

  await page.locator(`[data-why-pick="${INDEX[2].player}"]`).click();
  await expect(page.locator(`[data-why-pick="${INDEX[2].player}"]`)).toHaveAttribute('aria-pressed', 'true');
  await expect(replay(page)).toHaveAttribute('data-hand', String(h.handNumber));
  await toMoment(page, h);
  await expect(replay(page)).not.toHaveAttribute('data-playing');

  await page.locator('[data-why-control="toggle"]').click();
  await expect.poll(() => beat(page), { timeout: 10_000 }).toBeGreaterThan(stopOf(whyBeats(h)));
  await page.getByRole('tab', { name: 'How', exact: true }).click();
  const left = await beat(page);
  await page.waitForTimeout(2500);
  expect(await beat(page)).toBe(left);
  await page.getByRole('tab', { name: 'Why', exact: true }).click();
  await expect.poll(() => beat(page), { timeout: 10_000 }).toBeGreaterThan(left);
  await setHidden(page, true);
  const hidden = await beat(page);
  await page.waitForTimeout(2500);
  expect(await beat(page)).toBe(hidden);
  await setHidden(page, false);

  await toTick(page, bad.n);
  await expectMoment(page, h);
  await expectActor(page, bad);
  await page.locator('[data-why-control="toggle"]').click();
  await toTick(page, h.decisions.at(-1)!.n);
  await expect(page.locator('[data-why-result][data-shown]')).toHaveText(resultLine(h, bad), { timeout: 20_000 });

  await page.emulateMedia({ reducedMotion: 'reduce' });
  await openAboutTab(page, 'Why');
  await expectMoment(page, HANDS[0]);
  const still = await beat(page);
  await page.waitForTimeout(1500);
  expect(await beat(page)).toBe(still);
  await page.locator(`[data-why-pick="${INDEX[2].player}"]`).click();
  await expectMoment(page, HANDS[2]);
  await expect(page.locator('[data-why-lift]')).toHaveCount(0);
});
