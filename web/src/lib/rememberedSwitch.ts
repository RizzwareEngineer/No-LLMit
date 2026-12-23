import { createStore } from '@/lib/store';

export function rememberedSwitch(key: string, on: string, off: string) {
  const chosen = createStore<boolean | null>(null);
  let saved: boolean | null = null;
  const read = () => { try { return localStorage.getItem(key) === on; } catch { return false; } };
  const get = () => chosen.get() ?? (saved ??= read());
  const set = (next: boolean) => {
    if (next !== get()) chosen.set(next);
    try { localStorage.setItem(key, next ? on : off); } catch {}
  };
  return { get, set, subscribe: chosen.subscribe };
}
