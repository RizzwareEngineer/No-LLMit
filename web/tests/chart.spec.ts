import { devices, expect, test, type Page } from '@playwright/test';
import type { StatsPayload, TimelinePayload } from '../src/lib/contract';
import { openWeights } from '../src/lib/families';
import { series } from '../src/lib/series';
import { signed } from '../src/lib/format';
import type { ModelStats } from '../src/lib/stats';
import { onTable, parse, sampleAt } from '../src/lib/timeline';
import { CROWD_ENGINE_URL, STATS_ENGINE_URL } from './fixture/ports';
import { engineStats, routeToCrowdEngine, routeToStatsEngine } from './fixture/table';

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
});
