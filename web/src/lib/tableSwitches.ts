import { createContext, useContext, useSyncExternalStore } from "react";
import { DESK, isDraftA, isPhone, onLayoutChange } from "@/lib/layout";
import { CARD_CLASS, CARD_SIZES } from "@/lib/sizes";

// Card sizes in px, the card's 0.7 ratio: phones' 28x40 and desktop's 40x56. Every card on the table is this size: hole
// cards, the board, the deck and the button draw.
// Literal classes, so Tailwind sees each one.
export { CARD_CLASS, CARD_SIZES };

export type CardLook = 'a' | 'b' | 'c';
const cardLookOf = (search: string): CardLook | null => { const v = new URLSearchParams(search).get('cards'); return v === 'bold' ? 'c' : v === 'a' || v === 'b' || v === 'c' ? v : null; };
export const useCardLookParam = () => useSyncExternalStore(noSub, () => cardLookOf(location.search), () => null);
export const CardLookContext = createContext<CardLook | null>(null);
export const useCardLook = () => useContext(CardLookContext);
export const CARD_SIZES_C = [{ w: 31, h: 44 }, { w: 45, h: 64 }] as const;
export const CARD_CLASS_C = ['w-[31px] h-[44px]', 'w-[45px] h-[64px]'] as const;
export const HOLE_OVERLAP_C = [6, 12] as const;
export const cardClassOf = (size: number, look: CardLook | null) => (look === 'c' ? CARD_CLASS_C : CARD_CLASS)[size];
let pageLook: CardLook | null = null;
export const setPageCardLook = (l: CardLook | null) => { pageLook = l; };

// Phones keep today's size: the phone table's seats are laid out for it (phoneTable.ts). The layout is lib/layout's.
export const cardSizeNow = (): number => (isPhone() ? 0 : 1);
// The deck's size in px: the hole cards'.
// Draft A (app/a) draws the desktop table, so its deck and dealt cards are the desktop's.
export const deckSize = (size = cardSizeNow(), look: CardLook | null = pageLook) => { const s = look === 'c' ? CARD_SIZES_C : CARD_SIZES; return isDraftA() ? s[1] : s[size]; };

export const useCardSize = () => useSyncExternalStore(onLayoutChange, cardSizeNow, () => 0);

const query = (k: string) => new URLSearchParams(window.location.search).get(k);
const noSub = () => () => {};
const onUrl = (cb: () => void) => { addEventListener('popstate', cb); addEventListener('focuschange', cb); return () => { removeEventListener('popstate', cb); removeEventListener('focuschange', cb); }; };
// ?table=tall on draft A (/a): the tall table, the desktop's seat cards round a felt drawn tilted away (PokerTable).
export const useTallTable = () => useSyncExternalStore(noSub, () => query('table') === 'tall', () => false);
export const DEFAULT_TABLE = '5-10-200bb';
export const defaultTableOf = (keys: readonly string[]) => (keys.includes(DEFAULT_TABLE) ? DEFAULT_TABLE : keys[0] ?? null);
function tablesOverview(search: string) { return new URLSearchParams(search).get('tables') === '1'; }
export const urlIsLanding = () => !query('t') && !tablesOverview(location.search);
export const useTablesOverview = () => useSyncExternalStore(onUrl, () => tablesOverview(location.search), () => false);
export type ShellsDraft = { n: number; layout: 'a' | 'c' | null } | null;
const shellsKey = () => { if (!tablesOverview(location.search)) return ''; const n = Number(query('shells')), l = query('layout'); return Number.isInteger(n) && n >= 5 && n <= 16 ? `${n}:${l === 'a' || l === 'c' ? l : ''}` : ''; };
export const parseShells = (k: string): ShellsDraft => { if (!k) return null; const [n, l] = k.split(':'); return { n: Number(n), layout: l === 'a' || l === 'c' ? l : null }; };
export const useShellsKey = () => useSyncExternalStore(noSub, shellsKey, () => '');
// Run as the page is parsed: landing on the overview, the stage is hidden until the overview is drawn over it (page.tsx),
// so the first paint is not the single table.
export const OVERVIEW_FIRST = `(${tablesOverview})(location.search)&&!new URLSearchParams(location.search).get('t')&&matchMedia(${JSON.stringify(DESK)}).matches&&document.documentElement.setAttribute('data-overview','')`;
export type EdgesMode = 'buttons' | 'live' | 'outline';
const edgesMode = (): EdgesMode => { const e = query('edges'); return e === 'live' || e === 'outline' ? e : 'buttons'; };
export const useEdges = () => useSyncExternalStore(noSub, edgesMode, () => 'buttons' as const);
// ?t=KEY: the table in focus (the stream's key, e.g. 5-10-200bb), so Back, a reload or a shared link finds it.
export const useFocusParam = () => useSyncExternalStore(onUrl, () => query('t'), () => null);
// Each table opened from the overview is a history entry of its own, which counts how many such entries lead back to
// the overview (tablesDepth), so "All tables" goes back to it however many tables were visited, and Back walks them.
const depth = () => (history.state as { tablesDepth?: number } | null)?.tablesDepth ?? 0;
const setFocus = (key: string | null, push: boolean) => {
  const u = new URL(location.href);
  if (key) u.searchParams.set('t', key); else u.searchParams.delete('t');
  if (push) history.pushState({ tablesDepth: depth() + 1 }, '', u); else history.replaceState(history.state, '', u);
  dispatchEvent(new Event('focuschange'));
};
// history.go is asynchronous: a table opened before the traversal back lands would be undone by it, so the push waits
// for it (the latest one asked for wins).
let traversing: { key: string | null; timer: ReturnType<typeof setTimeout> } | null = null;
const landed = () => {
  if (!traversing) return;
  const { key, timer } = traversing;
  clearTimeout(timer);
  traversing = null;
  removeEventListener('popstate', landed);
  if (key) setFocus(key, true);
};
export const pushFocus = (key: string) => { if (traversing) traversing.key = key; else if (query('t') !== key) setFocus(key, true); };
// Drop ?t without a history entry (a key no table has, or one that has gone).
export const clearFocus = () => setFocus(null, false);
const setView = (overview: boolean, push: boolean, state: object) => {
  const u = new URL(location.href);
  u.searchParams.delete('t');
  if (overview) u.searchParams.set('tables', '1'); else u.searchParams.delete('tables');
  if (push) history.pushState(state, '', u); else history.replaceState(state, '', u);
  dispatchEvent(new Event('focuschange'));
};
export const openAllTables = () => { if (!traversing && urlIsLanding()) setView(true, true, { tablesDepth: 0, fromLanding: true }); };
export const backToLanding = () => {
  if (traversing || query('t')) return;
  if ((history.state as { fromLanding?: boolean } | null)?.fromLanding) history.back();
  else setView(false, true, { tablesDepth: 0 });
};
export const backToTables = () => {
  const d = depth();
  if (d <= 0) { if (traversing) traversing.key = null; else setView(true, false, history.state); return; }
  if (traversing) { traversing.key = null; return; }
  traversing = { key: null, timer: setTimeout(landed, 1000) }; // a traversal that never fires popstate frees the queue
  addEventListener('popstate', landed);
  history.go(-d);
};

// Which layout's tree to mount (lib/layout's switch): 'phone' or 'desk' once the page runs; null in the prerendered page
// and while it hydrates, where both trees are in the HTML and CSS shows one (md:hidden, max-md:hidden), so the first
// paint is right before any script. After that only the shown one is mounted: the other (half the page's elements on a
// phone) was laid out and updated with every state for nothing.
export const useLayout = () => useSyncExternalStore(onLayoutChange, () => (isPhone() ? 'phone' : 'desk'), () => null);
