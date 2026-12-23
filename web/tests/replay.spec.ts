import { expect, test, type Page } from '@playwright/test';
import type { TimelinePayload } from '../src/lib/contract';
import { engineSnapshot, engineStats, routeToFrozenEngine, routeToStatsEngine } from './fixture/table';
import { FROZEN_URL, STATS_ENGINE_URL } from './fixture/ports';
import { PLAY_MS } from '../src/components/replay/replay';

const bar = (page: Page) => page.locator('[data-stats-replay-bar]').first();
const count = (page: Page) => bar(page).locator('[data-replay-count] > :not([aria-hidden]) b').textContent().then(t => Number((t ?? '').replace(/,/g, '')));
const TODAY_ONLY = [3, 6, 8, 9, 10, 11, 12, 13];
const todayFigures = (page: Page) => page.locator('#stats-panel table tbody tr').evaluateAll((rows, cols) => rows.map(r => [...r.children].map(c => (c.textContent ?? '').trim())).filter(r => r[1] && r[1] !== '—').flatMap(r => cols.map(i => r[i])), TODAY_ONLY);
const syncedAt = (page: Page) => page.evaluate(() => ['#race-panel', '#stats-panel', '#pairwise-panel'].map(id => Number(document.querySelector(`${id} [data-sync-hand]`)?.getAttribute('data-sync-hand'))));

test('Replay plays Trends, Profiles and Matchups together over PLAY_MS, pauses, Exit replay returns all three to all time, and a replay left to run goes back to live by itself', async ({ page }) => {
  test.slow();
  const speed = 8, run = PLAY_MS / speed;
  await page.addInitScript(s => { (window as { __replaySpeed?: number }).__replaySpeed = s; }, speed);
  const { hands } = await (await fetch(`${FROZEN_URL}/api/stats/timeline`)).json() as { hands: number };
  await routeToFrozenEngine(page);
  await page.clock.install();
  await page.goto('/');
  await page.getByRole('button', { name: 'Stats', exact: true }).click();
  await expect(bar(page).getByRole('button', { name: 'Replay', exact: true })).toBeEnabled({ timeout: 20_000 });
  await page.locator('#stats-panel').click({ position: { x: 30, y: 20 }, scroll: 'none' });
  await expect.poll(async () => { await page.clock.runFor(100); return page.locator('.stats-room[data-glide]').count(); }).toBe(0);
  await expect(page.locator('#stats-panel')).toBeFocused();
  await bar(page).getByRole('button', { name: 'Replay', exact: true }).click();
  await expect(bar(page)).toContainText(`of ${hands.toLocaleString('en-US')}`);
  await expect(bar(page).locator('[data-stats-live]')).toHaveText('Exit replay');
  await page.clock.runFor(run / 4);
  const quarter = await count(page);
  expect(quarter).toBeGreaterThan(hands * 0.2);
  expect(quarter).toBeLessThan(hands * 0.5);
  await expect.poll(async () => { await page.clock.runFor(100); return (await syncedAt(page)).every(h => h >= 0 && h < hands); }).toBe(true);
  await expect.poll(async () => { await page.clock.runFor(100); return (await todayFigures(page)).length; }).toBeGreaterThan(0);
  expect((await todayFigures(page)).filter(f => f !== '—')).toEqual([]);
  await bar(page).getByRole('button', { name: 'Pause', exact: true }).click();
  const held = await count(page);
  await page.clock.runFor(run / 4);
  expect(await count(page)).toBe(held);
  await bar(page).getByRole('button', { name: 'Play', exact: true }).click();
  await page.clock.runFor(run / 8);
  expect(await count(page)).toBeGreaterThan(held);
  await bar(page).getByRole('button', { name: 'Exit replay', exact: true }).click();
  await expect(bar(page).locator('[data-stats-replay]')).toBeVisible();
  await expect.poll(async () => (await todayFigures(page)).some(f => f !== '—')).toBe(true);
  await expect.poll(() => syncedAt(page)).toEqual([hands, hands, hands]);
  await bar(page).getByRole('button', { name: 'Replay', exact: true }).click();
  await expect(bar(page).locator('[data-stats-live]')).toHaveText('Exit replay');
  await page.clock.runFor(run + 1000);
  await expect.poll(async () => { await page.clock.runFor(100); return bar(page).locator('[data-stats-replay]').count(); }).toBe(1);
  await expect.poll(() => syncedAt(page)).toEqual([hands, hands, hands]);
});

function timelineUpTo(hands: number, whole: TimelinePayload): TimelinePayload {
  const upTo = <R extends { fields: readonly string[]; rows: readonly (readonly (number | null)[])[] }>(t: R): R => ({ ...t, rows: t.rows.filter(r => r[0]! <= hands) });
  return {
    ...whole,
    hands,
    profiles: { ...whole.profiles, rows: whole.profiles.rows.map(([, model, played, ...figures]) => [hands, model, Math.min(played!, hands), ...figures]) } as TimelinePayload['profiles'],
    matchups: upTo(whole.matchups),
    table_matchups: upTo(whole.table_matchups),
    table_nets: upTo(whole.table_nets),
    lineups: whole.lineups.filter(([from]) => from <= hands),
    lineup_tables: whole.lineup_tables.slice(0, whole.lineups.filter(([from]) => from <= hands).length),
    hand_tables: whole.hand_tables.slice(0, hands),
  };
}

test('with a timeline older than the statistics, Replay asks for it again, and paused at its end the counter, Matchups and Profiles name the same number of hands', async ({ page }) => {
  const whole = await (await fetch(`${STATS_ENGINE_URL}/api/stats/timeline`)).json() as TimelinePayload;
  const { hands } = whole;
  const [snapshot, stats] = [await engineSnapshot(STATS_ENGINE_URL), await engineStats(STATS_ENGINE_URL)];
  const older = { ...stats, scope: { ...stats.scope, hands: hands - 3 } };
  let asked = 0, streams = 0, playHands = () => {};
  const played = new Promise<void>(done => { playHands = done; });
  await routeToStatsEngine(page);
  await page.route('**/live', async route => {
    if (++streams === 1) return route.fulfill({ contentType: 'text/event-stream', body: [snapshot, { now: snapshot.now, stats: older }].map(frame => `data: ${JSON.stringify(frame)}\n\n`).join('') });
    await played;
    return route.fallback();
  });
  await page.route('**/api/stats/timeline', route => (++asked === 1 ? route.fulfill({ json: timelineUpTo(hands - 3, whole) }) : route.fallback()));
  await page.goto('/');
  await page.getByRole('button', { name: 'Stats', exact: true }).click();
  await expect(bar(page).getByRole('button', { name: 'Replay', exact: true })).toBeEnabled({ timeout: 20_000 });
  await expect.poll(() => syncedAt(page)).toEqual([hands - 3, hands - 3, hands - 3]);
  playHands();
  await expect.poll(() => syncedAt(page)).toEqual([hands, hands, hands]);
  expect(asked).toBe(1);
  await bar(page).getByRole('button', { name: 'Replay', exact: true }).click();
  await expect.poll(() => asked).toBe(2);
  await bar(page).getByRole('button', { name: 'Pause', exact: true }).click();
  const slider = bar(page).getByRole('slider', { name: 'Replay hand' });
  await slider.press('End');
  await expect(slider).toHaveAttribute('aria-valuetext', `Hand ${hands} of ${hands}`);
  expect(await count(page)).toBe(hands);
  const matchups = page.locator('#pairwise-panel');
  await matchups.click({ position: { x: 30, y: 20 }, scroll: 'none' });
  await expect(page.locator('.stats-room[data-glide]')).toHaveCount(0);
  await matchups.getByRole('button', { name: 'All tables' }).click();
  await expect(matchups).toContainText(`over ${hands} hands together`);
  await expect.poll(() => page.locator('#stats-panel table tbody tr').evaluateAll(rows => Math.max(...rows.map(r => Number(r.children[1]?.textContent) || 0)))).toBe(hands);
  await expect.poll(() => syncedAt(page)).toEqual([hands, hands, hands]);
  await expect(bar(page).locator('[data-stats-live]')).toBeVisible();
  await slider.press('Home');
  expect(await count(page)).toBe(0);
  await slider.press('ArrowRight');
  expect(await count(page)).toBe(1);
  await bar(page).getByRole('button', { name: 'Exit replay', exact: true }).click();
  await expect(bar(page).locator('[data-stats-replay]')).toBeVisible();
  await expect.poll(() => syncedAt(page)).toEqual([hands, hands, hands]);
  expect(asked).toBe(2);
});
