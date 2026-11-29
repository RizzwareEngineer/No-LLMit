import type { Page } from '@playwright/test';
import type { SnapshotPayload, SnapshotTable, StreamFrame } from '../../src/lib/contract';
import { ENGINE_URL, FROZEN_URL, STATS_ENGINE_URL } from './ports';

const RANKS: Record<string, string> = { A: 'Ace', K: 'King', Q: 'Queen', J: 'Jack', T: '10' };
const SUITS: Record<string, string> = { h: 'hearts', d: 'diamonds', c: 'clubs', s: 'spades' };
export const cardName = (card: string) => `${RANKS[card[0]] ?? card[0]} of ${SUITS[card[1]]}`;
export const chips = (n: number) => n.toLocaleString('en-US');

export const DEFAULT_TABLE = '5-10-200bb';

export type DrawnTable = {
  seats: { seat: number; stack: string | null; cards: string[]; acting: boolean }[];
  board: string[];
  pot: string | null;
  bets: Record<string, string>;
};

export async function routeEngineTo(page: Page, target: string) {
  await page.route(`${ENGINE_URL}/**`, route => route.continue({ url: route.request().url().replace(ENGINE_URL, target) }));
}

export const routeToFrozenEngine = (page: Page) => routeEngineTo(page, FROZEN_URL);
export const routeToStatsEngine = (page: Page) => routeEngineTo(page, STATS_ENGINE_URL);

export async function frozenSnapshot(): Promise<SnapshotPayload> {
  const frames = await (await fetch(`${FROZEN_URL}/__frozen/snapshot`)).text();
  const first = frames.split('\n\n').find(f => f.includes('"type":"snapshot"'))!;
  const frame = JSON.parse(first.replace(/^data: /, '')) as StreamFrame;
  return frame.payload as SnapshotPayload;
}

export async function engineSnapshot(engine = ENGINE_URL): Promise<SnapshotPayload> {
  const controller = new AbortController();
  const response = await fetch(`${engine}/stream`, { signal: controller.signal });
  const reader = response.body!.getReader();
  const decoder = new TextDecoder();
  let text = '';
  for (;;) {
    const { value } = await reader.read();
    text += decoder.decode(value, { stream: true });
    const end = text.indexOf('\n\n');
    if (end >= 0) {
      controller.abort();
      return (JSON.parse(text.slice(0, end).replace(/^data: /, '')) as StreamFrame).payload as SnapshotPayload;
    }
  }
}

export function readTable(page: Page): Promise<DrawnTable> {
  return page.evaluate(() => {
    const shown = (e: Element) => e.getBoundingClientRect().width > 0 && getComputedStyle(e).visibility !== 'hidden';
    const screen = document.querySelector('section[data-screen]')!;
    const seats = [...screen.querySelectorAll<HTMLElement>('[data-seat]')].filter(shown).map(s => ({
      seat: Number(s.dataset.seat),
      stack: (s.querySelector('[data-lcp="seat-stack"]') ?? s.querySelector('[data-lod-text] > [data-chips]'))?.textContent?.trim() ?? null,
      cards: [...s.querySelectorAll('[data-hole] [role=img]')].filter(shown).map(c => c.getAttribute('aria-label') ?? ''),
      acting: s.classList.contains('border-animation') || !!s.querySelector('[data-clock-ring]'),
    }));
    const board = [...screen.querySelectorAll('[data-felt-cards] [role=img]')].filter(shown).map(c => c.getAttribute('aria-label') ?? '');
    const pot = [...screen.querySelectorAll('[aria-label^="Pot "]')].find(shown)?.getAttribute('aria-label')?.slice(4) ?? null;
    const bets = Object.fromEntries([...screen.querySelectorAll<HTMLElement>('[data-bet]')].filter(shown).map(b => [b.dataset.bet ?? '', b.querySelector('[data-chips]')?.textContent?.trim() ?? '']));
    return { seats: seats.sort((a, b) => a.seat - b.seat), board, pot, bets };
  });
}

export function expectedTable(table: SnapshotTable): DrawnTable {
  const state = table.state;
  const shownTurn = (table.turn?.payload as { playerIdx?: number } | undefined)?.playerIdx;
  const acting = state.street === 'complete' ? -1 : shownTurn ?? state.currentPlayerIdx;
  return {
    seats: state.players.map((p, i) => ({ seat: i, stack: chips(p.stack), cards: (p.holeCards ?? []).map(cardName), acting: i === acting })),
    board: state.communityCards.map(cardName),
    pot: state.street === 'complete' ? null : chips(state.pot),
    bets: state.street === 'complete' ? {} : Object.fromEntries(state.players.flatMap((p, i) => (p.currentBet > 0 ? [[String(i), chips(p.currentBet)]] : []))),
  };
}

export const handNumber = (page: Page) => page.locator('[data-box="hand-no"]').first().textContent().then(t => Number((t ?? '').replace(/\D/g, '')));

export async function recordMotion(page: Page) {
  await page.addInitScript(() => {
    const motion = { flights: 0 };
    Object.assign(window, { __motion: motion });
    new MutationObserver(records => {
      for (const r of records) for (const n of r.addedNodes) {
        if (n instanceof Element && (n.matches('[data-flight], [data-deck]') || n.querySelector('[data-flight], [data-deck]'))) motion.flights++;
      }
    }).observe(document, { childList: true, subtree: true });
  });
}

export const motionCount = (page: Page) => page.evaluate(() => (window as unknown as { __motion: { flights: number } }).__motion.flights);
export const resetMotion = (page: Page) => page.evaluate(() => { (window as unknown as { __motion: { flights: number } }).__motion.flights = 0; });
