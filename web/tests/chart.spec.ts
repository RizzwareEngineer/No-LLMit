import { devices, expect, test, type Page } from '@playwright/test';
import type { StatsPayload, TimelinePayload } from '../src/lib/contract';
import { openWeights } from '../src/lib/families';
import { series } from '../src/components/trends/series';
import { signed } from '../src/lib/format';
import type { ModelStats } from '../src/lib/stats';
import { onTable, parse, sampleAt } from '../src/components/replay/timeline';
import { CROWD_ENGINE_URL, STATS_ENGINE_URL } from './fixture/ports';
import { engineStats, expectAtRest, routeToCrowdEngine, routeToStatsEngine } from './fixture/table';

const chart = (page: Page) => page.getByRole('group', { name: /^bb\/100 over hands played/ });
const lines = (page: Page) => chart(page).locator('path[fill="none"]:not([stroke-dasharray])');
const labels = (page: Page) => chart(page).getByRole('button');
const legend = (page: Page) => page.getByRole('group', { name: 'Lines shown' });
const tooltipHand = (page: Page) => chart(page).getByText(/^Hand [\d,]+$/);

async function readTooltip(page: Page) {
  const [title, ...rows] = await tooltipHand(page).locator('xpath=..').locator(':scope > div').allInnerTexts();
  return { hand: Number(title.replace(/\D/g, '')), rows: rows.map(r => r.split('\n').map(cell => cell.trim()).filter(Boolean)) };
}

async function expectLines(page: Page, count: number) {
  await expect(lines(page)).toHaveCount(count);
  await expect(labels(page)).toHaveCount(count);
}

async function crowd() {
  const stats: StatsPayload = await engineStats(CROWD_ENGINE_URL);
  const timeline = parse(await (await fetch(`${CROWD_ENGINE_URL}/api/stats/timeline`)).json() as TimelinePayload);
  const played = (stats.models as ModelStats[]).filter(m => m.hands > 0);
  const seated = played.filter(m => stats.seated!.includes(m.name));
  const valuesAt = (models: ModelStats[], hand: number) => models
    .map(m => ({ name: m.name, line: onTable(timeline, m.name, series(m, 'bb100'), m.hands) }))
    .filter(({ line }) => line[0][0] <= hand)
    .map(({ name, line }) => ({ name, value: sampleAt(line, [hand])[0] }))
    .sort((a, b) => b.value - a.value)
    .map(({ name, value }) => [name, `${signed(value)} bb/100`]);
  return { played, seated, hands: timeline.hands, valuesAt };
}

async function openTrends(page: Page, routeToEngine = routeToCrowdEngine) {
  await routeToEngine(page);
  await page.goto('/');
  await page.getByRole('button', { name: 'Stats', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Replay', exact: true }).first()).toBeEnabled({ timeout: 20_000 });
  await expect(chart(page).locator('button').first()).toBeVisible();
}

test('a filter of the opened Trends chart changes which lines are drawn, the tooltip shows the hand and the value of each drawn model as in the data, an arrow key moves it, a switch in the legend takes its line away and back, and Escape closes the tooltip', async ({ page }) => {
  const { seated, hands, valuesAt } = await crowd();
  const open = seated.filter(m => openWeights(m.name)), closed = seated.filter(m => !openWeights(m.name));
  expect(Math.min(open.length, closed.length)).toBeGreaterThan(0);
  await openTrends(page);
  await page.getByRole('heading', { name: 'Trends' }).click();
  await expect(page.locator('.stats-room[data-glide]')).toHaveCount(0);
  await expect(legend(page).getByRole('button')).toHaveCount(seated.length);
  await expectLines(page, seated.length);

  const license = page.getByRole('group', { name: 'License' });
  await license.getByRole('button', { name: 'Proprietary' }).click();
  await expectLines(page, closed.length);
  await license.getByRole('button', { name: 'Open weights' }).click();
  await expectLines(page, open.length);

  const box = (await chart(page).boundingBox())!;
  await page.mouse.move(box.x + box.width * 0.5, box.y + box.height * 0.5);
  await expect(tooltipHand(page)).toBeVisible();
  const pointed = await readTooltip(page);
  expect(pointed.hand).toBeGreaterThan(0);
  expect(pointed.hand).toBeLessThan(hands);
  expect(pointed.rows).toEqual(valuesAt(open, pointed.hand));

  await chart(page).focus();
  await page.keyboard.press('ArrowRight');
  await expect.poll(async () => (await readTooltip(page)).hand).toBeGreaterThan(pointed.hand);
  const stepped = await readTooltip(page);
  expect(stepped.rows).toEqual(valuesAt(open, stepped.hand));
  await page.mouse.move(0, 0);
  await expect(tooltipHand(page)).toHaveCount(0);
  await page.keyboard.press('ArrowLeft');
  await expect(tooltipHand(page)).toBeVisible();
  const last = await readTooltip(page);
  expect(last.hand).toBe(hands);
  expect(last.rows).toEqual([...open].sort((a, b) => b.bb100 - a.bb100).map(m => [m.name, `${signed(m.bb100)} bb/100`]));

  const gone = open[0].name, left = open.slice(1);
  const shown = legend(page).getByRole('button', { name: gone, exact: true });
  await shown.click();
  await expect(shown).toHaveAttribute('aria-pressed', 'false');
  await expectLines(page, left.length);
  await chart(page).focus();
  await page.keyboard.press('ArrowLeft');
  await expect(tooltipHand(page)).toBeVisible();
  expect((await readTooltip(page)).rows.map(([name]) => name)).not.toContain(gone);
  await shown.click();
  await expect(shown).toHaveAttribute('aria-pressed', 'true');
  await expectLines(page, open.length);

  await chart(page).focus();
  await page.keyboard.press('ArrowLeft');
  await expect(tooltipHand(page)).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(tooltipHand(page)).toHaveCount(0);
});

for (const { range, hands } of [{ range: 'Last 100', hands: [40, 700] }, { range: 'Last 1,000', hands: [100, 1100] }]) {
  test(`a replay with "${range}" draws the lines`, async ({ page }) => {
    await openTrends(page);
    await page.getByRole('heading', { name: 'Trends' }).click();
    await expect(page.locator('.stats-room[data-glide]')).toHaveCount(0);
    await page.getByRole('group', { name: 'Hands shown' }).getByRole('button', { name: range, exact: true }).click();
    await page.getByRole('button', { name: 'Replay', exact: true }).first().click();
    await page.getByRole('button', { name: 'Pause', exact: true }).first().click();
    for (const hand of hands) {
      await page.getByRole('slider', { name: 'Replay hand' }).first().fill(String(hand));
      const { seated, valuesAt } = await crowd();
      await expectLines(page, valuesAt(seated, hand).length);
    }
  });
}

test('with fewer than 100 hands, each line ends at the height of its value', async ({ page }) => {
  const { models }: StatsPayload = await engineStats(STATS_ENGINE_URL);
  const best = [...models as ModelStats[]].sort((a, b) => b.bb100 - a.bb100).map(m => m.bb100);
  await openTrends(page, routeToStatsEngine);
  await page.getByRole('heading', { name: 'Trends' }).click();
  await expect(page.locator('.stats-room[data-glide]')).toHaveCount(0);
  await expectLines(page, best.length);
  await expect.poll(async () => {
    const ends = await lines(page).evaluateAll(paths => paths.map(p => Number(p.getAttribute('d')!.split(',').at(-1))));
    const [top, bottom] = [Math.min(...ends), Math.max(...ends)];
    return ends.sort((a, b) => a - b).map(y => Math.round(100 * (bottom - y) / (bottom - top)));
  }).toEqual(best.map(v => Math.round(100 * (v - best.at(-1)!) / (best[0] - best.at(-1)!))));
});

const resetZoom = (page: Page) => chart(page).getByRole('button', { name: 'Reset zoom' });

async function handsAcross(page: Page, point: (x: number, y: number) => Promise<void> = (x, y) => page.mouse.move(x, y)) {
  const { x, y, width, height } = (await chart(page).boundingBox())!;
  const hands: number[] = [];
  for (const share of [0.002, 0.45, 0.998]) {
    await point(x + width * share, y + height - 4);
    await expect(tooltipHand(page)).toBeVisible();
    hands.push((await readTooltip(page)).hand);
  }
  return hands;
}

async function openedTrends(page: Page) {
  await openTrends(page);
  await page.getByRole('heading', { name: 'Trends' }).click();
  await expect(page.locator('.stats-room[data-glide]')).toHaveCount(0);
  const { x, y, width, height } = (await chart(page).boundingBox())!;
  return { at: (share: number) => [x + width * share, y + height - 4] as const, width };
}

async function wheelWithCtrl(page: Page, delta: number, times: number) {
  await page.keyboard.down('Control');
  for (let i = 0; i < times; i++) await page.mouse.wheel(0, delta);
  await page.keyboard.up('Control');
}

test('Ctrl and the wheel zoom the Trends chart around the pointer, "Reset zoom" and a double click show every hand again, and the wheel without Ctrl moves the page', async ({ page }) => {
  const { hands } = await crowd();
  const { at } = await openedTrends(page);
  await expect.poll(async () => (await handsAcross(page)).at(-1)).toBe(hands);
  const [first, middle] = await handsAcross(page);

  for (const showAll of [() => resetZoom(page).click(), () => page.mouse.dblclick(...at(0.45))]) {
    await page.mouse.move(...at(0.45));
    await wheelWithCtrl(page, -50, 2);
    await expect(resetZoom(page)).toBeVisible();
    await expect.poll(async () => { const [from, , to] = await handsAcross(page); return Math.abs((to - from) / (hands - first) - Math.exp(-1)); }).toBeLessThan(0.02);
    expect(Math.abs((await handsAcross(page))[1] - middle)).toBeLessThan(hands * 0.01);
    await showAll();
    await expect(resetZoom(page)).toHaveCount(0);
    await expect.poll(() => handsAcross(page)).toEqual([first, middle, hands]);
  }

  const top = await page.evaluate(() => scrollY);
  await page.mouse.move(...at(0.45));
  await page.mouse.wheel(0, 300);
  await expect.poll(() => page.evaluate(() => scrollY)).toBeGreaterThan(top);
  await expect(resetZoom(page)).toHaveCount(0);
});

test('a drag moves the zoomed hands of the Trends chart and stops at the first and the last hand', async ({ page }) => {
  const { hands } = await crowd();
  const { at, width } = await openedTrends(page);
  await expect.poll(async () => (await handsAcross(page)).at(-1)).toBe(hands);
  const [first] = await handsAcross(page);
  await page.mouse.move(...at(0.45));
  await wheelWithCtrl(page, -50, 2);
  await expect.poll(async () => { const [from, , to] = await handsAcross(page); return Math.abs((to - from) / (hands - first) - Math.exp(-1)); }).toBeLessThan(0.02);
  const zoomed = await handsAcross(page), shown = zoomed[2] - zoomed[0];
  const drag = async (by: number) => {
    const [x, y] = at(0.45);
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + by, y, { steps: 5 });
    await expect(tooltipHand(page)).toHaveCount(0);
    await page.mouse.up();
  };

  await drag(-width * 0.1);
  const moved = await handsAcross(page);
  expect(moved[0]).toBeGreaterThan(zoomed[0] + shown * 0.05);
  expect(Math.abs(moved[2] - moved[0] - shown)).toBeLessThanOrEqual(1);
  for (let i = 0; i < 6; i++) await drag(-width * 0.4);
  const right = await handsAcross(page);
  expect(right[2]).toBe(hands);
  expect(Math.abs(right[2] - right[0] - shown)).toBeLessThanOrEqual(1);
  for (let i = 0; i < 8; i++) await drag(width * 0.4);
  const left = await handsAcross(page);
  expect(left[0]).toBe(first);
  expect(Math.abs(left[2] - left[0] - shown)).toBeLessThanOrEqual(1);
});

test.describe('on a phone', () => {
  const { viewport, userAgent, isMobile, hasTouch, deviceScaleFactor } = devices['iPhone 13'];
  test.use({ viewport, userAgent, isMobile, hasTouch, deviceScaleFactor });

  test('the filter sheet of the Trends chart opens, and a choice in it changes the lines', async ({ page }) => {
    const { played, seated } = await crowd();
    expect(played.length).toBeGreaterThan(seated.length);
    await openTrends(page);
    await expectLines(page, seated.length);
    const sheet = page.getByRole('dialog', { name: 'Trends filters' });
    await expect(sheet).toBeHidden();
    await page.getByRole('button', { name: 'Filters', exact: true }).click();
    await expect(sheet).toBeVisible();
    const over = await sheet.getByRole('group').evaluateAll(groups => groups.flatMap(g => {
      const box = g.getBoundingClientRect();
      return [...g.querySelectorAll('button')].filter(b => b.getBoundingClientRect().top < box.top || b.getBoundingClientRect().bottom > box.bottom).map(b => `${g.getAttribute('aria-label')}: ${b.textContent}`);
    }));
    expect(over, 'buttons that stick out of their group').toEqual([]);
    await sheet.getByRole('button', { name: 'All models', exact: true }).click();
    await sheet.getByRole('button', { name: 'Done', exact: true }).click();
    await expect(sheet).toBeHidden();
    await expect(page.getByRole('button', { name: 'Filters · 1', exact: true })).toBeVisible();
    await expectLines(page, played.length);
  });

  test('two fingers twice as far apart show half of the hands of the Trends chart', async ({ page }) => {
    await openTrends(page);
    await chart(page).scrollIntoViewIfNeeded();
    await expectAtRest(page, 'stats');
    const legendBelowCard = () => legend(page).evaluate(e => Math.round(e.getBoundingClientRect().bottom - e.parentElement!.getBoundingClientRect().bottom));
    await expect.poll(legendBelowCard, 'the chart leaves room for its whole legend').toBeLessThanOrEqual(0);
    const across = () => handsAcross(page, (x, y) => page.touchscreen.tap(x, y));
    await expect.poll(across).toEqual(await across());
    const [from, , to] = await across();
    const { x, y, width, height } = (await chart(page).boundingBox())!;
    const touch = await page.context().newCDPSession(page);
    const fingers = (apart: number) => [-1, 1].map((side, id) => ({ id, x: x + width * (0.4 + side * apart), y: y + height / 2 }));
    await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: fingers(0.1) });
    for (const apart of [0.101, 0.15, 0.2]) await touch.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: fingers(apart) });
    await expect(tooltipHand(page)).toHaveCount(0);
    await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await expect(resetZoom(page)).toBeVisible();
    await expect.poll(async () => { const [first, , last] = await across(); return (last - first) / (to - from); }).toBeCloseTo(0.5, 1);
    await resetZoom(page).tap();
    await expect.poll(across).toEqual([from, expect.any(Number), to]);
  });
});
