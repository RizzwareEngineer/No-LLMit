import { approach } from '@/lib/screenGate';
import { snapTop } from '@/lib/snap';
import { fromCard } from '@/lib/statsScreens';
import { createStore, useStore } from '@/lib/store';

const screens = () => [...document.querySelectorAll<HTMLElement>('[data-screen]')];
const topOf = (el: HTMLElement) => el.getBoundingClientRect().top + window.scrollY;

let pendingY: number | null = null;
let pendingId: string | null = null;
let clearTimer: ReturnType<typeof setTimeout> | undefined;
const settle = () => {
  pendingY = null;
  pendingId = null;
  clearTimeout(clearTimer);
};
export const stopPaging = settle;

export function pageBy(dir: 1 | -1) {
  if (performance.now() < heldUntil) { queued = dir; return true; }
  const y = pendingY ?? window.scrollY;
  const h = window.innerHeight;
  const list = screens();
  const tops = list.map(topOf);
  const here = list[tops.findIndex(t => Math.abs(t - y) < 2)];
  const card = fromCard(here?.dataset.back, dir);
  if (card.overview) {
    backToOverview();
    if (card.then !== null && performance.now() < heldUntil) queued = card.then;
    return true;
  }
  if (dir > 0 && here?.hasAttribute('data-end')) return false;
  let top = dir > 0 ? tops.find(t => t > y + 1) : tops.findLast(t => t < y - 1);
  if (top === undefined) return false;
  top = dir > 0 ? Math.min(top, y + h) : Math.max(top, y - h);
  const at = top;
  scrollToTop(Math.min(top, document.documentElement.scrollHeight - h), list[tops.findIndex(t => Math.abs(t - at) < 2)]?.id ?? '');
  return true;
}

const QUEUED_MS = 80;

export function pageTo(id: string, instant = false) {
  const el = document.getElementById(id);
  if (el) scrollToTop(topOf(el), id, instant);
}

let heldUntil = 0, queued: 1 | -1 | null = null, release: ReturnType<typeof setTimeout> | undefined;
export const hold = (ms: number) => {
  heldUntil = performance.now() + ms;
  clearTimeout(release);
  release = setTimeout(() => {
    const dir = queued;
    queued = null;
    if (dir !== null && performance.now() >= heldUntil) pageBy(dir);
  }, Math.max(0, ms) + QUEUED_MS);
};

const onScreen = createStore('');
export const { get: currentScreen, set: setScreen } = onScreen;
export const useScreen = () => useStore(onScreen, '');
export const backToOverview = () => window.dispatchEvent(new Event('overview'));
export const isPaging = () => pendingId !== null;
let restY: number | null = null;

export function resnap(min = 0, travel = false) {
  const target = pendingId !== null ? document.getElementById(pendingId) : null;
  const list = screens();
  const y = window.scrollY;
  const h = window.innerHeight;
  settle();
  let el = target;
  if (!el) {
    const inside = list.find(s => { const t = topOf(s); return t <= y + 1 && y + h <= t + s.offsetHeight + 1; });
    if (inside && topOf(inside) >= min) { restY = y; return; }
    const shown = list.filter(s => topOf(s) >= min - 1), top = snapTop(shown.map(topOf), y, travel ? restY : null, h);
    el = shown.find(s => topOf(s) === top) ?? null;
  }
  if (el) restY = topOf(el);
  if (!el || Math.abs(topOf(el) - y) < 1) return;
  window.dispatchEvent(new CustomEvent('screenchange', { detail: el.id }));
  window.scrollTo({ top: topOf(el), behavior: 'instant' });
}

function scrollToTop(top: number, id: string, instant = false) {
  pendingY = top;
  pendingId = id || null;
  clearTimeout(clearTimer);
  clearTimer = setTimeout(settle, 1000);
  window.addEventListener('scrollend', () => resnap(), { once: true });
  approach(top);
  window.dispatchEvent(new CustomEvent('screenchange', { detail: id }));
  window.scrollTo(instant ? { top, behavior: 'instant' } : { top });
}

export function scrollsInside(el: Element | null, dir: number) {
  for (; el && el !== document.documentElement && el !== document.body; el = el.parentElement) {
    const { overflowY } = getComputedStyle(el);
    if ((overflowY !== 'auto' && overflowY !== 'scroll') || el.scrollHeight - el.clientHeight <= 2) continue;
    if (dir > 0 ? el.scrollTop + el.clientHeight < el.scrollHeight - 1 : el.scrollTop >= 1) return true;
  }
  return false;
}
