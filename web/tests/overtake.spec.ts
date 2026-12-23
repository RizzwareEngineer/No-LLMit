import { expect, test, type Page } from '@playwright/test';
import { routeToCrowdEngine } from './fixture/table';

const [LEADER, CHASER] = ['Mistral Large 3', 'Qwen3 235B A22B'];
const BEFORE = 1195, AFTER = 1220;

const ranking = (page: Page) => page.getByRole('group', { name: /over hands played\./ }).getByRole('button').evaluateAll(labels => labels.map(l => l.querySelector('img')!.alt.replace(/ logo$/, '')));
const bursts = (page: Page) => page.evaluate(() => (window as unknown as { __bursts: string[] }).__bursts);

async function replayTo(page: Page, hand: number) {
  await page.getByRole('slider', { name: 'Replay hand' }).first().fill(String(hand));
  await page.clock.runFor(3000);
}

async function openReplay(page: Page) {
  await page.addInitScript(() => {
    const seen: string[] = [];
    (window as unknown as { __bursts: string[] }).__bursts = seen;
    new MutationObserver(changes => changes.forEach(c => c.addedNodes.forEach(n => n instanceof HTMLElement && n.dataset.burst && seen.push(n.dataset.burst)))).observe(document, { childList: true, subtree: true });
  });
  await routeToCrowdEngine(page);
  await page.clock.install();
  await page.goto('/');
  await page.getByRole('button', { name: 'Stats', exact: true }).click();
  const replay = page.getByRole('button', { name: 'Replay', exact: true }).first();
  await expect(replay).toBeEnabled({ timeout: 20_000 });
  await page.getByRole('heading', { name: 'Trends' }).click();
  const legend = page.getByRole('group', { name: 'Lines shown' });
  await expect(async () => { await page.clock.runFor(200); await expect(legend).toBeVisible({ timeout: 100 }); }).toPass();
  await page.clock.runFor(2000);
  for (const name of await legend.getByRole('button').allInnerTexts()) if (![LEADER, CHASER].includes(name)) await legend.getByRole('button', { name, exact: true }).click();
  await replay.click();
  await page.getByRole('button', { name: 'Pause', exact: true }).first().click();
  await replayTo(page, BEFORE);
  expect(await ranking(page)).toEqual([LEADER, CHASER]);
}

async function playPast(page: Page, hand: number) {
  const count = page.locator('[data-stats-replay-bar]').first().getByRole('slider');
  await page.getByRole('button', { name: 'Play', exact: true }).first().click();
  for (let i = 0; i < 100 && Number(await count.inputValue()) < hand; i++) await page.clock.runFor(100);
  await page.getByRole('button', { name: 'Pause', exact: true }).first().click();
}

test('when one model overtakes another in a replay, their labels swap and the effect plays once, and a change of the metric changes the order without it', async ({ page }) => {
  await openReplay(page);
  const earlier = (await bursts(page)).length;
  await playPast(page, AFTER);
  expect(await ranking(page)).toEqual([CHASER, LEADER]);
  expect((await bursts(page)).slice(earlier)).toEqual([CHASER]);

  await replayTo(page, 1245);
  expect(await ranking(page)).toEqual([LEADER, CHASER]);
  const played = (await bursts(page)).length;
  await page.getByRole('group', { name: 'Metric' }).getByRole('button', { name: 'Chips' }).click();
  await page.clock.runFor(1000);
  expect(await ranking(page)).toEqual([CHASER, LEADER]);
  expect(await bursts(page)).toHaveLength(played);
});

test('in a replay of the last 100 hands, the tooltip under a still pointer closes when its hand has left the chart', async ({ page }) => {
  await openReplay(page);
  await replayTo(page, 600);
  await page.getByRole('group', { name: 'Hands shown' }).getByRole('button', { name: 'Last 100', exact: true }).click();
  await page.getByRole('button', { name: 'Play', exact: true }).first().click();
  const chart = page.getByRole('group', { name: /over hands played\./ }), tooltip = chart.getByText(/^Hand [\d,]+$/);
  const box = (await chart.boundingBox())!;
  await page.mouse.move(box.x + box.width * 0.4, box.y + box.height * 0.5);
  await page.clock.runFor(200);
  await expect(tooltip).toBeVisible();
  for (let i = 0; i < 120; i++) await page.clock.runFor(100);
  await expect(tooltip).toHaveCount(0);
});

test.describe('with reduced motion', () => {
  test.use({ contextOptions: { reducedMotion: 'reduce' } });

  test('an overtake in a replay swaps the labels and plays no effect', async ({ page }) => {
    await openReplay(page);
    await playPast(page, AFTER);
    expect(await ranking(page)).toEqual([CHASER, LEADER]);
    expect(await bursts(page)).toEqual([]);
  });
});
