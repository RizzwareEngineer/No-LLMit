'use client';

import { useSyncExternalStore } from 'react';

type Listener = () => void;
type Readable<T> = { get: () => T; subscribe: (listener: Listener) => Listener };

export function createStore<T>(value: T) {
  const listeners = new Set<Listener>();
  const set = (next: T) => { if (next !== value) { value = next; listeners.forEach(l => l()); } };
  const subscribe = (listener: Listener) => { listeners.add(listener); return () => { listeners.delete(listener); }; };
  return { get: () => value, set, subscribe };
}

export const usePick = <T, P>({ get, subscribe }: Readable<T>, onServer: T, pick: (value: T) => P) =>
  useSyncExternalStore(subscribe, () => pick(get()), () => pick(onServer));
export const useStore = <T>(store: Readable<T>, onServer: T) => usePick(store, onServer, value => value);
