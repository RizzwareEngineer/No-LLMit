import { createContext, useContext, useSyncExternalStore } from "react";
import { DESK, isDraftA, isPhone, onLayoutChange } from "@/lib/layout";
import { CARD_CLASS, CARD_SIZES } from "@/lib/sizes";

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

export const cardSizeNow = (): number => (isPhone() ? 0 : 1);
export const deckSize = (size = cardSizeNow(), look: CardLook | null = pageLook) => { const s = look === 'c' ? CARD_SIZES_C : CARD_SIZES; return isDraftA() ? s[1] : s[size]; };

export const useCardSize = () => useSyncExternalStore(onLayoutChange, cardSizeNow, () => 0);

const query = (k: string) => new URLSearchParams(window.location.search).get(k);
const noSub = () => () => {};
const onUrl = (cb: () => void) => { addEventListener('popstate', cb); addEventListener('focuschange', cb); return () => { removeEventListener('popstate', cb); removeEventListener('focuschange', cb); }; };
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
export const OVERVIEW_FIRST = `(${tablesOverview})(location.search)&&!new URLSearchParams(location.search).get('t')&&matchMedia(${JSON.stringify(DESK)}).matches&&document.documentElement.setAttribute('data-overview','')`;
export type EdgesMode = 'buttons' | 'live' | 'outline';
const edgesMode = (): EdgesMode => { const e = query('edges'); return e === 'live' || e === 'outline' ? e : 'buttons'; };
export const useEdges = () => useSyncExternalStore(noSub, edgesMode, () => 'buttons' as const);
export const useFocusParam = () => useSyncExternalStore(onUrl, () => query('t'), () => null);
const depth = () => (history.state as { tablesDepth?: number } | null)?.tablesDepth ?? 0;
const setFocus = (key: string | null, push: boolean) => {
  const u = new URL(location.href);
  if (key) u.searchParams.set('t', key); else u.searchParams.delete('t');
  if (push) history.pushState({ tablesDepth: depth() + 1 }, '', u); else history.replaceState(history.state, '', u);
  dispatchEvent(new Event('focuschange'));
};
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
  traversing = { key: null, timer: setTimeout(landed, 1000) };
  addEventListener('popstate', landed);
  history.go(-d);
};

export const useLayout = () => useSyncExternalStore(onLayoutChange, () => (isPhone() ? 'phone' : 'desk'), () => null);
