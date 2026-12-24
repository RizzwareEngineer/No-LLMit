import { approach } from './screenGate';
import { type Screen, restingStop } from './snap';
import { createStore, useStore } from '@/lib/store';

const topOf = (el: HTMLElement) => el.getBoundingClientRect().top + window.scrollY;
export const screens = (): Screen[] => [...document.querySelectorAll<HTMLElement>('[data-screen]')].map(el => ({ id: el.id, top: topOf(el), height: el.offsetHeight }));

const onScreen = createStore('');
export const { get: currentScreen, set: setScreen } = onScreen;
export const useScreen = () => useStore(onScreen, '');

const target = createStore<string | null>(null);
export const { get: targetScreen, set: setTargetScreen } = target;

let pending: { id: string; top: number } | null = null;
let clearTimer: ReturnType<typeof setTimeout> | undefined;
const settle = () => {
  pending = null;
  clearTimeout(clearTimer);
};
export const stopPaging = () => { settle(); setTargetScreen(null); };
export const isPaging = () => !!pending?.id;
export const pagingFrom = () => pending?.top ?? window.scrollY;

let restY: number | null = null;

export function resnap(min = 0, travel = false) {
  const to = pending?.id ? document.getElementById(pending.id) : null;
  const y = window.scrollY;
  settle();
  const stop = to ? { id: to.id, top: topOf(to) } : restingStop(screens(), y, window.innerHeight, min, travel ? restY : null);
  if (!stop) return;
  restY = stop.top;
  if (Math.abs(stop.top - y) < 1) return;
  setTargetScreen(stop.id);
  window.scrollTo({ top: stop.top, behavior: 'instant' });
}

export function scrollToScreen(id: string, top: number, instant = false) {
  pending = { id, top };
  clearTimeout(clearTimer);
  clearTimer = setTimeout(settle, 1000);
  window.addEventListener('scrollend', () => resnap(), { once: true });
  approach(top);
  setTargetScreen(id);
  window.scrollTo(instant ? { top, behavior: 'instant' } : { top });
}

export function pageToTop(behavior: ScrollBehavior) {
  stopPaging();
  approach(0);
  window.scrollTo({ top: 0, behavior });
}

export function pageTo(id: string, instant = false) {
  const el = document.getElementById(id);
  if (el) scrollToScreen(id, topOf(el), instant);
}

export function scrollsInside(el: Element | null, dir: number) {
  for (; el && el !== document.documentElement && el !== document.body; el = el.parentElement) {
    const { overflowY } = getComputedStyle(el);
    if ((overflowY !== 'auto' && overflowY !== 'scroll') || el.scrollHeight - el.clientHeight <= 2) continue;
    if (dir > 0 ? el.scrollTop + el.clientHeight < el.scrollHeight - 1 : el.scrollTop >= 1) return true;
  }
  return false;
}
