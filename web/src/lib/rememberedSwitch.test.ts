import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { rememberedSwitch } from './rememberedSwitch';

let stored: Record<string, string>;
beforeEach(() => {
  stored = {};
  vi.stubGlobal('localStorage', { getItem: (k: string) => stored[k] ?? null, setItem: (k: string, v: string) => { stored[k] = v; } });
});
afterEach(() => vi.unstubAllGlobals());

describe('a switch that the browser remembers', () => {
  it.each([['yes', true], ['no', false], ['maybe', false], [undefined, false]])('with %s saved starts as %s', (word, on) => {
    if (word) stored.key = word;
    expect(rememberedSwitch('key', 'yes', 'no').get()).toBe(on);
  });

  it('starts off where storage is refused, and still switches', () => {
    const refuse = () => { throw new Error('blocked'); };
    vi.stubGlobal('localStorage', { getItem: refuse, setItem: refuse });
    const toggle = rememberedSwitch('key', 'yes', 'no');
    expect(toggle.get()).toBe(false);
    toggle.set(true);
    expect(toggle.get()).toBe(true);
  });

  it('saves its word, and tells its listeners only when it changes', () => {
    stored.key = 'yes';
    const toggle = rememberedSwitch('key', 'yes', 'no'), heard = vi.fn();
    toggle.subscribe(heard);
    toggle.set(true);
    expect([stored.key, heard.mock.calls.length]).toEqual(['yes', 0]);
    toggle.set(false);
    expect([toggle.get(), stored.key, heard.mock.calls.length]).toEqual([false, 'no', 1]);
  });
});

describe('the sound switch', () => {
  it('keeps its choice under the key and words that returning visitors have saved', async () => {
    vi.useFakeTimers();
    vi.resetModules();
    vi.stubGlobal('AudioContext', class { state = 'running'; });
    const { isSoundOn, setSoundOn } = await import('./sound');
    setSoundOn(true);
    expect([isSoundOn(), stored]).toEqual([true, { 'nollmit:sound': 'on' }]);
    setSoundOn(false);
    expect([isSoundOn(), stored]).toEqual([false, { 'nollmit:sound': 'off' }]);
    vi.useRealTimers();
  });
});
