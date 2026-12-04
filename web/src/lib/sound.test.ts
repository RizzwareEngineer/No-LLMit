import { afterEach, describe, expect, it, vi } from 'vitest';
import { unlockOnFirstGesture } from './sound';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('the first-gesture sound unlock', () => {
  it('hands back a cleanup that takes both listeners off, so a later pointerdown or keydown makes no AudioContext', () => {
    vi.useFakeTimers();
    let made = 0;
    vi.stubGlobal('window', new EventTarget());
    vi.stubGlobal('localStorage', { getItem: () => 'on' });
    vi.stubGlobal('AudioContext', class {
      state = 'suspended';
      constructor() { made++; }
      resume() { return Promise.resolve(); }
      suspend() { return Promise.resolve(); }
    });
    const cleanup = unlockOnFirstGesture();
    cleanup();
    window.dispatchEvent(new Event('pointerdown'));
    window.dispatchEvent(new Event('keydown'));
    expect(made).toBe(0);
  });
});
