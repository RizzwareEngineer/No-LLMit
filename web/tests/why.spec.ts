import { readFileSync } from 'node:fs';
import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { openAboutTab, routeToStatsEngine } from './fixture/table';
import { WHY_SWITCH_MS, featuredOf, resultLine, sourceLine, stopOf, whyBeats, type WhyDecision, type WhyHand, type WhyIndexEntry } from '../src/lib/whyReplay';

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

type Fade = { to: string; ms: number };
type Frame = { same: boolean; desk: number[] | null; hand: string | null; pressed: string[]; fades: Fade[]; lift: boolean; scale: number; liftFades: boolean };
type Recorder = { __frames: Frame[]; __raf: number };

const record = (page: Page) => page.evaluate(() => {
  const w = window as unknown as Recorder;
  const table = document.querySelector('[data-why-frame] [data-live-table]');
  const fades = (e: Element | null) => (e?.getAnimations() ?? []).flatMap(a => {
    const k = a.playState === 'running' && a.effect instanceof KeyframeEffect ? a.effect.getKeyframes() : [];
    return k.some(f => f.filter !== undefined) ? [{ to: String(k.at(-1)!.filter), ms: Number(a.effect!.getTiming().duration) }] : [];
  });
  w.__frames = [];
  const tick = () => {
    const desk = document.querySelector<HTMLElement>('[data-why-frame] [data-desk-table]'), r = desk?.getBoundingClientRect(), lifted = document.querySelector('[data-why-lift]');
    const scale = desk ? getComputedStyle(desk).scale : 'none';
    w.__frames.push({
      same: document.querySelector('[data-why-frame] [data-live-table]') === table,
      desk: r && r.width > 0 && r.height > 0 ? [r.x, r.y, r.width, r.height] : null,
      hand: document.querySelector('[data-why-replay]')!.getAttribute('data-hand'),
      pressed: [...document.querySelectorAll('[data-why-pick][aria-pressed="true"]')].map(e => e.getAttribute('data-why-pick')!),
      fades: fades(document.querySelector('[data-why-frame] [data-desk-seat][data-seat="0"]')),
      lift: !!lifted,
      scale: scale === 'none' ? 1 : parseFloat(scale),
      liftFades: fades(lifted).length > 0,
    });
    w.__raf = requestAnimationFrame(tick);
  };
  tick();
});

const recorded = (page: Page) => page.evaluate(async () => {
  const w = window as unknown as Recorder;
  await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
  cancelAnimationFrame(w.__raf);
  return w.__frames;
});

const setHidden = (page: Page, hidden: boolean) => page.evaluate(h => {
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => (h ? 'hidden' : 'visible') });
  document.dispatchEvent(new Event('visibilitychange'));
}, hidden);

test('opening Why holds the first move until the seat lift lands and jumps to the bad move with its reason, a chip fades the old hand out and the new one in on the same table after easing a lifted card home, Play runs on to the result, and the replay pauses while another About view is shown or the tab is hidden', async ({ page }) => {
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

  const one = HANDS[1], was = String(HANDS[0].handNumber);
  const box = (await deskBox(page).boundingBox())!;
  await record(page);
  await page.locator(`[data-why-pick="${INDEX[1].player}"]`).click();
  await expect(page.locator(`[data-why-pick="${INDEX[1].player}"]`)).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator(`[data-why-pick="${INDEX[0].player}"]`)).toHaveAttribute('aria-pressed', 'false');
  await expect(replay(page)).toHaveAttribute('data-hand', String(one.handNumber));
  const swap = await recorded(page);
  expect(swap.every(f => f.same && f.desk), 'the same table stays on screen in every frame').toBe(true);
  expect(swap.every(f => f.desk!.every((v, i) => Math.abs(v - swap[0].desk![i]) <= 1)), 'the table does not move').toBe(true);
  const shown = swap.findIndex(f => f.hand !== was), leaving = swap.slice(0, shown).filter(f => f.fades.length);
  expect(leaving.some(f => f.fades.some(a => a.to === 'opacity(0)' && a.ms === WHY_SWITCH_MS.out)), 'the old hand fades out before the new hand shows').toBe(true);
  expect(leaving.every(f => f.pressed.join() === INDEX[1].player), 'the pressed chip moves at once').toBe(true);
  expect(swap[shown].fades.some(a => a.to === 'opacity(1)' && a.ms === WHY_SWITCH_MS.in), 'the new hand fades in').toBe(true);
  const after = (await deskBox(page).boundingBox())!;
  for (const k of ['x', 'y', 'width', 'height'] as const) expect(Math.abs(after[k] - box[k]), `reasoning box ${k}`).toBeLessThanOrEqual(1);

  await expect(replay(page)).toHaveAttribute('data-lift', 'on');
  await page.waitForFunction(() => {
    const desk = document.querySelector('[data-why-frame] [data-desk-table]');
    return !!document.querySelector('[data-why-lift]') && !!desk && parseFloat(getComputedStyle(desk).scale) > 1.5;
  });
  await record(page);
  await page.locator(`[data-why-pick="${INDEX[2].player}"]`).click();
  await expect(page.locator(`[data-why-pick="${INDEX[2].player}"]`)).toHaveAttribute('aria-pressed', 'true');
  await expect(replay(page)).toHaveAttribute('data-hand', String(h.handNumber));
  const lift = await recorded(page);
  const picked = lift.slice(lift.findIndex(f => f.pressed.includes(INDEX[2].player)));
  const home = picked.findIndex(f => !f.lift), back = picked.slice(0, home);
  expect(back.length, 'the lifted card is still lifted right after the pick').toBeGreaterThan(2);
  expect(back.every((f, i) => i === 0 || f.scale <= back[i - 1].scale + 0.001), 'the lifted card shrinks back towards its seat').toBe(true);
  expect(back.some(f => f.scale > 1.01 && f.scale < back[0].scale - 0.01), 'the lifted card eases back, it does not snap').toBe(true);
  expect(picked[home].scale, 'the card is back in its seat when it is let go').toBeCloseTo(1, 2);
  expect(lift.every(f => !f.liftFades), 'the lifted card never fades').toBe(true);
  expect(back.every(f => f.hand === String(one.handNumber)), 'the card is home before the new hand shows').toBe(true);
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
