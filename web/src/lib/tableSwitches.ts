import { useSyncExternalStore } from "react";
import { DESK, isPhone, onLayoutChange } from "@/lib/layout";

export type View = { t: string | null; tables: boolean };
export function resolveView(search: string, nav: string, state: unknown): { view: View; legacy: boolean } {
  const ok = (v: unknown): v is View => !!v && typeof v === 'object' && typeof (v as View).tables === 'boolean' && ((v as View).t === null || typeof (v as View).t === 'string');
  const q = new URLSearchParams(search), t = q.get('t'), tables = q.get('tables') === '1';
  if (t || tables) return { view: { t: t || null, tables }, legacy: true };
  const held = (nav === 'reload' || nav === 'back_forward') && state && typeof state === 'object' ? (state as { view?: unknown }).view : null;
  return { view: ok(held) ? { t: held.t, tables: held.tables } : { t: null, tables: false }, legacy: false };
}
function bootView(resolve: typeof resolveView, desk: string | null): View {
  const entry = performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined;
  let nav = 'navigate';
  try { if (entry && new URL(entry.name).pathname === location.pathname) nav = entry.type; } catch { nav = 'navigate'; }
  const r = resolve(location.search, nav, history.state);
  const u = new URL(location.href);
  if (r.legacy) { u.searchParams.delete('t'); u.searchParams.delete('tables'); }
  try { history.scrollRestoration = 'manual'; } catch {}
  history.replaceState(Object.assign({ tablesDepth: 0 }, history.state, { view: r.view, model: null }), '', u.pathname + u.search);
  if (desk && r.view.tables && !r.view.t && matchMedia(desk).matches) document.documentElement.setAttribute('data-overview', '');
  return r.view;
}
export const OVERVIEW_FIRST = `try{(${bootView})(${resolveView},${JSON.stringify(DESK)})}catch(e){}`;
const heldView = (): View | null => {
  const v = (history.state as { view?: View } | null)?.view;
  return v && typeof v.tables === 'boolean' && (v.t === null || typeof v.t === 'string') ? v : null;
};
const current = (): View => heldView() ?? bootView(resolveView, null);
const onPop = () => {
  if (!heldView()) history.replaceState({ tablesDepth: 0, ...history.state, view: { t: null, tables: false } }, '');
  dispatchEvent(new Event('focuschange'));
};
if (typeof window !== 'undefined') addEventListener('popstate', onPop);
const onView = (cb: () => void) => { addEventListener('focuschange', cb); return () => removeEventListener('focuschange', cb); };
export const DEFAULT_TABLE = '5-10-200bb';
export const defaultTableOf = (keys: readonly string[]) => (keys.includes(DEFAULT_TABLE) ? DEFAULT_TABLE : keys[0] ?? null);
export const urlIsLanding = () => { const v = current(); return !v.t && !v.tables; };
export const useTablesOverview = () => useSyncExternalStore(onView, () => current().tables, () => false);
export const useFocusParam = () => useSyncExternalStore(onView, () => current().t, () => null);
const depth = () => (history.state as { tablesDepth?: number } | null)?.tablesDepth ?? 0;
const go = (next: View, push: boolean, extra: object) => {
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
