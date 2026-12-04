import { useSyncExternalStore } from "react";
import { DESK, isDraftA, isPhone, onLayoutChange } from "@/lib/layout";
import { CARD_CLASS, CARD_SIZES } from "@/lib/sizes";

export { CARD_CLASS, CARD_SIZES };

export const cardSizeNow = (): number => (isPhone() ? 0 : 1);
export const deckSize = (size = cardSizeNow()) => (isDraftA() ? CARD_SIZES[1] : CARD_SIZES[size]);

export const useCardSize = () => useSyncExternalStore(onLayoutChange, cardSizeNow, () => 0);

export type View = { t: string | null; tables: boolean };
export const VIEW_KEY = 'no-llmit:view';
export function resolveView(search: string, nav: string, state: unknown, stored: string | null): { view: View; legacy: boolean } {
  const ok = (v: unknown): v is View => !!v && typeof v === 'object' && typeof (v as View).tables === 'boolean' && ((v as View).t === null || typeof (v as View).t === 'string');
  const q = new URLSearchParams(search), t = q.get('t'), tables = q.get('tables') === '1';
  if (t || tables) return { view: { t: t || null, tables }, legacy: true };
  if (nav !== 'reload' && nav !== 'back_forward') return { view: { t: null, tables: false }, legacy: false };
  const held = state && typeof state === 'object' ? (state as { view?: unknown }).view : null;
  if (ok(held)) return { view: { t: held.t, tables: held.tables }, legacy: false };
  let saved: unknown = null;
  try { saved = stored ? JSON.parse(stored) : null; } catch { saved = null; }
  return { view: ok(saved) ? { t: saved.t, tables: saved.tables } : { t: null, tables: false }, legacy: false };
}
function bootView(resolve: typeof resolveView, key: string, desk: string | null): View {
  const entry = performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined;
  let nav = 'navigate';
  try { if (entry && new URL(entry.name).pathname === location.pathname) nav = entry.type; } catch { nav = 'navigate'; }
  let stored: string | null = null;
  try { stored = sessionStorage.getItem(key); } catch { stored = null; }
  const r = resolve(location.search, nav, history.state, stored);
  const u = new URL(location.href);
  if (r.legacy) { u.searchParams.delete('t'); u.searchParams.delete('tables'); }
  try { history.scrollRestoration = 'manual'; } catch {}
  history.replaceState(Object.assign({ tablesDepth: 0 }, history.state, { view: r.view, model: null }), '', u.pathname + u.search);
  try { sessionStorage.setItem(key, JSON.stringify(r.view)); } catch { stored = null; }
  if (desk && r.view.tables && !r.view.t && matchMedia(desk).matches) document.documentElement.setAttribute('data-overview', '');
  return r.view;
}
export const OVERVIEW_FIRST = `try{(${bootView})(${resolveView},${JSON.stringify(VIEW_KEY)},${JSON.stringify(DESK)})}catch(e){}`;
const sameView = (a: View, b: View) => a.t === b.t && a.tables === b.tables;
const heldView = (): View | null => {
  const v = (history.state as { view?: View } | null)?.view;
  return v && typeof v.tables === 'boolean' && (v.t === null || typeof v.t === 'string') ? v : null;
};
let view: View | null = null;
const save = (v: View) => { try { sessionStorage.setItem(VIEW_KEY, JSON.stringify(v)); } catch { return; } };
const current = (): View => {
  if (view) return view;
  view = heldView() ?? bootView(resolveView, VIEW_KEY, null);
  return view;
};
const onPop = () => {
  const held = heldView();
  if (!held) { history.replaceState({ tablesDepth: 0, ...history.state, view: current() }, ''); return; }
  if (view && sameView(view, held)) return;
  view = held;
  save(held);
  dispatchEvent(new Event('focuschange'));
};
if (typeof window !== 'undefined') addEventListener('popstate', onPop);
const query = (k: string) => new URLSearchParams(window.location.search).get(k);
const noSub = () => () => {};
const onView = (cb: () => void) => { addEventListener('focuschange', cb); return () => removeEventListener('focuschange', cb); };
export const useTallTable = () => useSyncExternalStore(noSub, () => query('table') === 'tall', () => false);
export const DEFAULT_TABLE = '5-10-200bb';
export const defaultTableOf = (keys: readonly string[]) => (keys.includes(DEFAULT_TABLE) ? DEFAULT_TABLE : keys[0] ?? null);
export const urlIsLanding = () => { const v = current(); return !v.t && !v.tables; };
export const useTablesOverview = () => useSyncExternalStore(onView, () => current().tables, () => false);
export const useFocusParam = () => useSyncExternalStore(onView, () => current().t, () => null);
const depth = () => (history.state as { tablesDepth?: number } | null)?.tablesDepth ?? 0;
const go = (next: View, push: boolean, extra: object) => {
  view = next;
  save(next);
  const state = { ...history.state, ...extra, view: next, model: null };
  if (push) history.pushState(state, ''); else history.replaceState(state, '');
  dispatchEvent(new Event('focuschange'));
};
const setFocus = (key: string | null, push: boolean) => go({ ...current(), t: key }, push, push ? { tablesDepth: depth() + 1, fromLanding: false } : {});
let traversing: { key: string | null; timer: ReturnType<typeof setTimeout> } | null = null;
const landed = () => {
  if (!traversing) return;
  const { key, timer } = traversing;
  clearTimeout(timer);
  traversing = null;
  removeEventListener('popstate', landed);
  if (key) setFocus(key, true);
  else if (current().t) setView(true, false, {});
};
export const pushFocus = (key: string) => { if (traversing) traversing.key = key; else if (current().t !== key) setFocus(key, true); };
export const clearFocus = () => setFocus(null, false);
const setView = (overview: boolean, push: boolean, extra: object) => go({ t: null, tables: overview }, push, extra);
export const openAllTables = () => { if (!traversing && urlIsLanding()) setView(true, true, { tablesDepth: 0, fromLanding: true }); };
export const stepTo = (key: string) => {
  if (traversing || !urlIsLanding()) { pushFocus(key); return; }
  setView(true, true, { tablesDepth: 0, fromLanding: true });
  setFocus(key, true);
};
export const backToTables = () => {
  const d = depth();
  if (d <= 0) { if (traversing) traversing.key = null; else setView(true, false, {}); return; }
  if (traversing) { traversing.key = null; return; }
  traversing = { key: null, timer: setTimeout(landed, 1000) };
  addEventListener('popstate', landed);
  history.go(-d);
};

export const useLayout = () => useSyncExternalStore(onLayoutChange, () => (isPhone() ? 'phone' : 'desk'), () => null);
