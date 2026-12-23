'use client';

import { createStore, useStore } from '@/lib/store';

const shown = createStore<string | null>(null);
const held = (): string | null => {
  const m = (history.state as { model?: unknown } | null)?.model;
  return typeof m === 'string' ? m : null;
};

export function forgetModel() {
  if (held() !== null) history.replaceState({ ...history.state, model: null }, '');
  shown.set(null);
}

export function openModel(name: string) {
  if (held() !== null) history.replaceState({ ...history.state, model: name }, '');
  else history.pushState({ ...history.state, model: name }, '');
  shown.set(name);
}

export function closeModel() {
  if (held() !== null) { history.back(); return; }
  shown.set(null);
}

if (typeof window !== 'undefined') addEventListener('popstate', () => shown.set(held()));

export const useModelView = () => useStore(shown, null);

export const modelButton = (name: string) => ({ type: 'button' as const, 'data-model': name, onClick: () => openModel(name) });
