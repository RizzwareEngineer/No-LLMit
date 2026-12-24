import { describe, expect, it, vi } from 'vitest';
import { createStore } from './store';

describe('a store', () => {
  it('tells each listener once about a new value, which they can then read', () => {
    const store = createStore('a'), read: string[] = [];
    store.subscribe(() => read.push(`first ${store.get()}`));
    store.subscribe(() => read.push(`second ${store.get()}`));
    store.set('b');
    expect(read).toEqual(['first b', 'second b']);
  });

  it('tells nobody about the value it already holds', () => {
    const store = createStore('a'), heard = vi.fn();
    store.subscribe(heard);
    store.set('a');
    expect(heard).not.toHaveBeenCalled();
  });

  it('tells a listener that has left nothing more, and still tells the others', () => {
    const store = createStore(0), left = vi.fn(), stayed = vi.fn();
    const leave = store.subscribe(left);
    store.subscribe(stayed);
    leave();
    store.set(1);
    expect([left.mock.calls.length, stayed.mock.calls.length]).toEqual([0, 1]);
  });

  it('is not heard by the listeners of another store', () => {
    const one = createStore(0), other = createStore(0), heard = vi.fn();
    other.subscribe(heard);
    one.set(1);
    expect([heard.mock.calls.length, other.get()]).toEqual([0, 0]);
  });
});
