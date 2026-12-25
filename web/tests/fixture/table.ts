import { type Page, expect, test } from '@playwright/test';
import type { StatsPayload, StreamFrame, TablePayload } from '../../src/lib/contract';
import { CROWD_ENGINE_URL, ENGINE_URL, FROZEN_URL, EMPTY_ENGINE_URL, STATS_ENGINE_URL } from './ports';
import { blockReader, frameIn } from './stream';

const RANKS: Record<string, string> = { A: 'Ace', K: 'King', Q: 'Queen', J: 'Jack', T: '10' };
const SUITS: Record<string, string> = { h: 'hearts', d: 'diamonds', c: 'clubs', s: 'spades' };
export const cardName = (card: string) => `${RANKS[card[0]] ?? card[0]} of ${SUITS[card[1]]}`;
export const chips = (n: number) => n.toLocaleString('en-US');

export const DEFAULT_TABLE = '5-10-200bb';

export type DrawnTable = {
  seats: { seat: number; position: string | null; stack: string | null; cards: string[]; acting: boolean }[];
  board: string[];
  pot: string | null;
  bets: Record<string, string>;
};

async function routeEngineTo(page: Page, target: string) {
  await page.route(`${ENGINE_URL}/**`, route => route.continue({ url: route.request().url().replace(ENGINE_URL, target) }));
}

export type FrozenClient = {
  offline(on: boolean): Promise<void>;
  first(frame: StreamFrame): Promise<void>;
  push(...frames: StreamFrame[]): Promise<number>;
};

export async function routeToFrozenEngine(page: Page): Promise<FrozenClient> {
  const id = `${test.info().testId}-${test.info().repeatEachIndex}`;
  const control = `${FROZEN_URL}/__frozen/c/${id}`;
  await routeEngineTo(page, `${FROZEN_URL}/c/${id}`);
  return {
    offline: async on => { await fetch(`${control}/offline?on=${on ? 1 : 0}`); },
    first: async frame => { await fetch(`${control}/first`, { method: 'POST', body: JSON.stringify(frame) }); },
    push: async (...frames) => ((await (await fetch(`${control}/push`, { method: 'POST', body: frames.map(f => JSON.stringify(f)).join('\n') })).json()) as { streams: number }).streams,
  };
}

export type Snapshot = { now: number; tables: Record<string, TablePayload> };

export const frozenAction = async () => frameIn(await (await fetch(`${FROZEN_URL}/__frozen/action`)).text()) as Snapshot;
export const routeToStatsEngine = (page: Page) => routeEngineTo(page, STATS_ENGINE_URL);
export const routeToEmptyEngine = (page: Page) => routeEngineTo(page, EMPTY_ENGINE_URL);
export const routeToCrowdEngine = (page: Page) => routeEngineTo(page, CROWD_ENGINE_URL);

export const frozenSnapshot = async () => frameIn(await (await fetch(`${FROZEN_URL}/__frozen/snapshot`)).text()) as Snapshot;

export async function* liveFrames(engine: string): AsyncGenerator<StreamFrame, void> {
  const controller = new AbortController();
  try {
    const response = await fetch(`${engine}/live`, { signal: controller.signal });
    const reader = response.body!.getReader();
    const decoder = new TextDecoder(), read = blockReader();
    for (;;) {
      const { value, done } = await reader.read();
      if (done) return;
      for (const block of read(decoder.decode(value, { stream: true }))) yield frameIn(block);
    }
  } finally {
    controller.abort();
  }
}

async function firstWith(engine: string, part: 'tables' | 'stats'): Promise<StreamFrame> {
  for await (const frame of liveFrames(engine)) if (frame[part]) return frame;
  throw new Error(`${engine} closed the stream before it sent its ${part}`);
}

export const engineSnapshot = async (engine = ENGINE_URL) => await firstWith(engine, 'tables') as Snapshot;
export const engineStats = async (engine: string) => (await firstWith(engine, 'stats')).stats as StatsPayload;

export function readTable(page: Page): Promise<DrawnTable> {
  return page.evaluate(() => {
    const shown = (e: Element) => e.getBoundingClientRect().width > 0 && getComputedStyle(e).visibility !== 'hidden';
    const screen = document.querySelector('section[data-screen]')!;
    const seats = [...screen.querySelectorAll<HTMLElement>('[data-seat]')].filter(shown).map(s => ({
      seat: Number(s.dataset.seat),
      position: s.querySelector('[data-position]')?.textContent?.trim() ?? null,
      stack: (s.querySelector('[data-lcp="seat-stack"]') ?? s.querySelector('[data-lod-text] [data-chips]'))?.textContent?.trim() ?? null,
      cards: [...s.querySelectorAll('[data-hole] [role=img]')].filter(shown).map(c => c.getAttribute('aria-label') ?? ''),
      acting: s.classList.contains('border-animation') || !!s.querySelector('[data-clock-ring]'),
    }));
    const board = [...screen.querySelectorAll('[data-felt-cards] [role=img]')].filter(shown).map(c => c.getAttribute('aria-label') ?? '');
    const pot = [...screen.querySelectorAll('[aria-label^="Pot "]')].find(shown)?.getAttribute('aria-label')?.slice(4) ?? null;
    const bets = Object.fromEntries([...screen.querySelectorAll<HTMLElement>('[data-bet]')].filter(shown).map(b => [b.dataset.bet ?? '', b.querySelector('[data-chips]')?.textContent?.trim() ?? '']));
    return { seats: seats.sort((a, b) => a.seat - b.seat), board, pot, bets };
  });
}

export function expectedTable(table: TablePayload): DrawnTable {
  const state = table.state;
  const acting = state.street === 'complete' ? -1 : table.turn?.playerIdx ?? state.currentPlayerIdx;
  return {
    seats: state.players.map((p, i) => ({ seat: i, position: p.position, stack: chips(p.stack), cards: (p.holeCards ?? []).map(cardName), acting: i === acting })),
    board: state.communityCards.map(cardName),
    pot: state.street === 'complete' ? null : chips(state.pot),
    bets: state.street === 'complete' ? {} : Object.fromEntries(state.players.flatMap((p, i) => (p.currentBet > 0 ? [[String(i), chips(p.currentBet)]] : []))),
  };
}

export const handNumber = (page: Page) => page.locator('[data-box="hand-no"]').first().textContent().then(t => Number((t ?? '').replace(/\D/g, '')));

export function readPnl(page: Page): Promise<{ names: string[]; amounts: string[] }> {
  return page.evaluate(() => {
    const shown = (e: Element) => e.getBoundingClientRect().width > 0 && getComputedStyle(e).visibility !== 'hidden';
    const panel = [...document.querySelectorAll('[data-pnl="table"]')].find(shown);
    if (!panel) return { names: [], amounts: [] };
    return {
      names: [...panel.querySelectorAll('img[alt$=" logo"]')].map(i => i.getAttribute('alt')!.replace(/ logo$/, '')),
      amounts: [...panel.querySelectorAll('[data-chips]')].filter(shown).map(e => e.textContent?.trim() ?? ''),
    };
  });
}

export const sizesOf = (page: Page, selector: string) => page.locator(selector).filter({ visible: true })
  .evaluateAll(all => [...new Set((all as HTMLElement[]).map(e => `${e.offsetWidth}x${e.offsetHeight}`))]);

export const clickStats = (page: Page) => page.getByRole('button', { name: 'Stats', exact: true }).first().click();
export const clickTile = (page: Page, panel: string) => page.locator(panel).click({ position: { x: 30, y: 20 }, scroll: 'none' });
export const settled = (page: Page) => expect(page.locator('.stats-room[data-glide]')).toHaveCount(0);
export async function openTile(page: Page, panel: string) {
  await clickTile(page, panel);
  await expect(page.locator(panel)).toBeFocused();
  await settled(page);
}
export const overview = (page: Page) => page.getByRole('link', { name: /^Table / });
export const dpad = (page: Page) => page.getByRole('group', { name: 'Neighbour tables' });
export const allTables = (page: Page) => dpad(page).getByRole('button', { name: 'All tables' });

export const shotClock = (page: Page) => page.locator('.stage-zoom [data-reasoning]').getByText(/^\d+s$/);
export const statusRow = (page: Page) => page.locator('section[data-screen] [data-status-row]').first();

export function sortedKeys(keys: string[]) {
  const spec = (k: string) => k.split('-').map(n => parseInt(n, 10));
  return [...keys].sort((a, b) => { const [sa, ba, da] = spec(a), [sb, bb, db] = spec(b); return ba - bb || sa - sb || da - db; });
}

export const tableName = (key: string) => { const [sb, bb, depth] = key.split('-'); return `${sb}/${bb}, ${parseInt(depth, 10)} BB`; };

const DECK = [...'23456789TJQKA'].flatMap(rank => [...'shdc'].map(suit => rank + suit));
export function finishedHand(st: TablePayload['state'], now: number): TablePayload['state'] {
  const used = new Set([...st.communityCards, ...st.players.flatMap(p => p.holeCards ?? [])]);
  return {
    ...st,
    street: 'complete',
    currentPlayerIdx: -1,
    nextHandAt: now + 30_000,
    communityCards: [...st.communityCards, ...DECK.filter(c => !used.has(c))].slice(0, 5),
    winners: [{ playerIdx: 0, amount: st.pot || 30, handDesc: 'High card' }],
    players: st.players.map(p => ({ ...p, currentBet: 0 })),
  };
}

export async function expectAtRest(page: Page, id: 'stats' | 'about') {
  await expect.poll(() => page.evaluate(id => new Promise<boolean>(done => { const y = scrollY; setTimeout(() => done(scrollY === y && Math.abs(document.getElementById(id)!.getBoundingClientRect().top) < 2), 300); }), id)).toBe(true);
}

export async function openAbout(page: Page) {
  await page.goto('/');
  await expect(async () => {
    await page.locator('[data-about-pill]').or(page.locator('[data-tab-bar]').getByRole('button', { name: 'About' })).filter({ visible: true }).first().click({ timeout: 2000 });
    await expect(page.locator('article[data-about]').filter({ visible: true }).first()).toBeInViewport({ timeout: 3000 });
  }).toPass({ timeout: 30_000 });
  await expectAtRest(page, 'about');
}

export async function openAboutTab(page: Page, name: 'How' | 'Why' | 'Next') {
  await openAbout(page);
  await page.locator('article[data-about]').filter({ visible: true }).getByRole('tab', { name, exact: true }).click();
}

export async function addressTrail(page: Page) {
  await page.addInitScript(() => {
    const seen = new Set<string>();
    const here = () => seen.add(location.pathname + location.search + location.hash);
    (window as unknown as { __seen: Set<string> }).__seen = seen;
    for (const k of ['pushState', 'replaceState'] as const) {
      const f = history[k].bind(history);
      history[k] = (data, unused, url) => { f(data, unused, url); here(); };
    }
    addEventListener('popstate', here);
    addEventListener('hashchange', here);
    setInterval(here, 20);
  });
  return () => page.evaluate(() => [...(window as unknown as { __seen: Set<string> }).__seen]);
}
