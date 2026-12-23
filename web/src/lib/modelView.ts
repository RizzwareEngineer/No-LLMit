'use client';

import { useSyncExternalStore } from 'react';

let shown: string | null = null;
const subs = new Set<() => void>();
const emit = () => subs.forEach(f => f());
const held = (): string | null => {
  const m = (history.state as { model?: unknown } | null)?.model;
  return typeof m === 'string' ? m : null;
};
const set = (next: string | null) => { if (next !== shown) { shown = next; emit(); } };

export function forgetModel() {
  if (held() !== null) history.replaceState({ ...history.state, model: null }, '');
  set(null);
}

export function openModel(name: string) {
  if (held() !== null) history.replaceState({ ...history.state, model: name }, '');
  else history.pushState({ ...history.state, model: name }, '');
  set(name);
}

export function closeModel() {
  if (held() !== null) { history.back(); return; }
  set(null);
}

if (typeof window !== 'undefined') addEventListener('popstate', () => set(held()));
const subscribe = (f: () => void) => { subs.add(f); return () => { subs.delete(f); }; };

export const useModelView = () => useSyncExternalStore(subscribe, () => shown, () => null);

export const modelButton = (name: string) => ({ type: 'button' as const, 'data-model': name, onClick: () => openModel(name) });
