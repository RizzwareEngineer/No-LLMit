import { createStore } from '@/lib/store';

export function late<T>(load: () => Promise<T>) {
  const { get, set, subscribe } = createStore<T | null>(null);
  let asked: Promise<void> | null = null;
  return { get View() { return get(); }, subscribe, load: () => asked ??= load().catch(load).then(set, e => { asked = null; throw e; }) };
}
