import { expect, test, type Page } from '@playwright/test';
import { DEFAULT_TABLE, type FrozenClient, frozenSnapshot, routeToFrozenEngine, tableName } from './fixture/table';
import type { SnapshotPayload } from '../src/lib/contract';

const PAUSE_MS = 4000;
let seq = 300000;

async function recordRiffles(page: Page) {
  await page.addInitScript(() => {
    const seen: string[] = [];
    Object.assign(window, { __riffles: seen });
    const note = (e: Element) => seen.push(e.closest('[data-live-table]') ? 'about' : e.closest('[data-overview-cell]') ? 'overview' : 'stage');
    new MutationObserver(rs => {
      for (const r of rs) {
        if (r.type === 'attributes' && r.target instanceof Element && r.target.getAttribute('data-deck') === 'riffle') note(r.target);
        for (const n of r.addedNodes) if (n instanceof Element) for (const e of [n, ...n.querySelectorAll('[data-deck="riffle"]')]) if (e.matches('[data-deck="riffle"]')) note(e);
      }
    }).observe(document, { childList: true, subtree: true, attributes: true, attributeFilter: ['data-deck'] });
  });
}
const riffles = (page: Page) => page.evaluate(() => (window as unknown as { __riffles: string[] }).__riffles.slice());

class Dealer {
  hand: Record<string, number>;
  constructor(private snap: SnapshotPayload, private client: FrozenClient) {
    this.hand = Object.fromEntries(Object.entries(snap.tables).map(([k, t]) => [k, t.state.handNumber]));
  }
  private state(key: string, over: object) { return { ...this.snap.tables[key].state, handNumber: this.hand[key], ...over }; }
  end(key: string) {
    const s = this.snap.tables[key].state;
    return this.client.push({ seq: seq++, table: key, type: 'game_state', payload: this.state(key, {
      street: 'complete', currentPlayerIdx: -1, nextHandInMs: PAUSE_MS,
      winners: [{ playerIdx: 0, amount: s.pot || 30, handDesc: 'High card', handType: 'High card' }],
      players: s.players.map(p => ({ ...p, currentBet: 0 })),
    }) });
  }
  next(key: string) {
    this.hand[key]++;
    return this.client.push(
      { seq: seq++, table: key, type: 'hand_start', payload: { handNumber: this.hand[key] } },
      { seq: seq++, table: key, type: 'game_state', payload: this.state(key, { street: 'preflop', communityCards: [], winners: [], nextHandInMs: 0 }) },
    );
  }
}

async function dealer(page: Page) {
  await recordRiffles(page);
  return new Dealer(await frozenSnapshot(), await routeToFrozenEngine(page));
}
const pause = (page: Page) => page.waitForTimeout(PAUSE_MS - 300);
async function handOver(page: Page, d: Dealer, keys: string[]) {
  for (const k of keys) await d.end(k);
  await pause(page);
  for (const k of keys) await d.next(k);
}

test('no shuffle on a load: the hand the page loaded into ends with no riffle, and the next one watched whole does riffle', async ({ page }) => {
  const d = await dealer(page);
  await page.goto('/');
  await expect(page.locator('[data-desk-table] [data-seat]').first()).toBeVisible();
  await handOver(page, d, [DEFAULT_TABLE]);
  expect(await riffles(page)).toEqual([]);
  await page.waitForTimeout(500);
  await d.end(DEFAULT_TABLE);
  await expect.poll(() => riffles(page), { timeout: PAUSE_MS }).toEqual(['stage']);
});

test('no shuffle on the overview over hand changes on every table', async ({ page }) => {
  const d = await dealer(page);
  await page.goto('/?tables=1');
  await expect(page.getByRole('link', { name: /^Table / }).first()).toBeVisible();
  const keys = Object.keys(d.hand);
  await handOver(page, d, keys);
  await page.waitForTimeout(500);
  await handOver(page, d, keys);
  expect(await riffles(page)).toEqual([]);
});

test('no shuffle on the About screen over hand changes', async ({ page }) => {
  const d = await dealer(page);
  await page.goto('/');
  await expect(page.locator('[data-desk-table] [data-seat]').first()).toBeVisible();
  await page.locator('[data-about-pill]').first().click();
  await expect(page.locator('[data-live-table]')).toBeInViewport();
  await handOver(page, d, [DEFAULT_TABLE]);
  await page.waitForTimeout(500);
  await handOver(page, d, [DEFAULT_TABLE]);
  expect(await riffles(page)).toEqual([]);
});

test('no shuffle at the first hand change after a table switch, from the overview or by the d-pad, and one at the end of the first hand watched whole', async ({ page }) => {
  const d = await dealer(page);
  await page.goto('/?tables=1');
  await page.getByRole('link', { name: `Table ${tableName('1-2-100bb')}` }).click();
  await expect(page).toHaveURL(/[?&]t=1-2-100bb/);
  await page.waitForTimeout(800);
  await handOver(page, d, ['1-2-100bb']);
  expect(await riffles(page)).toEqual([]);
  await page.waitForTimeout(500);
  await d.end('1-2-100bb');
  await expect.poll(() => riffles(page), { timeout: PAUSE_MS }).toEqual(['stage']);
  await pause(page);
  await d.next('1-2-100bb');
  await page.getByRole('group', { name: 'Neighbour tables' }).getByRole('button', { name: tableName(DEFAULT_TABLE).replace(', ', ' · ') }).click();
  await expect(page).toHaveURL(new RegExp(`[?&]t=${DEFAULT_TABLE}`));
  await page.waitForTimeout(800);
  await handOver(page, d, [DEFAULT_TABLE]);
  expect(await riffles(page)).toEqual(['stage']);
  await page.waitForTimeout(500);
  await d.end(DEFAULT_TABLE);
  await expect.poll(() => riffles(page), { timeout: PAUSE_MS }).toEqual(['stage', 'stage']);
});
