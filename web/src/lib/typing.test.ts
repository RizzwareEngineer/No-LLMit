import { describe, expect, it } from 'vitest';
import { typedSoFar, typingMs } from './stream';

describe("the reason's typing speed", () => {
  it('is 25 ms per character times the pace, 1 when absent', () => {
    expect(typingMs(100)).toBe(25);
    expect(typingMs(100, 0)).toBe(25);
    expect(typingMs(100, 0.5)).toBe(12.5);
    expect(typingMs(100, 1.5)).toBe(37.5);
  });

  it('ends a reason inside the reasoning pause plus the pause after the action, at any pace', () => {
    for (const pace of [0.1, 0.25, 0.5, 1, 1.5, 2]) {
      for (const chars of [1, 50, 200, 395, 400, 600, 1000, 5000]) {
        const engineMs = (Math.min(Math.max(25 * chars + 200, 5000), 10000) + 5000) * pace;
        expect(chars * typingMs(chars, pace), `${chars} chars at pace ${pace}`).toBeLessThanOrEqual(engineMs + 1e-9);
      }
    }
  });
});

describe('where the typing stands', () => {
  it('resumes a panel remounted mid-reason where the typing stands, not at the first character', () => {
    const text = 'x'.repeat(200);
    expect(typedSoFar(text, '7:3', null, 1000)).toBe(0);
    expect(typedSoFar(text, '7:3', { key: '7:2', at: 0 }, 1000)).toBe(0);
    expect(typedSoFar(text, '7:3', { key: '7:3', at: 0 }, 1000)).toBe(40);
    expect(typedSoFar(text, '7:3', { key: '7:3', at: 0 }, 6000)).toBe(201);
    expect(typedSoFar(text, '', { key: '', at: 0 }, 1000)).toBe(0);
  });

  it('types a new turn with the same words afresh, however soon it comes', () => {
    const text = 'Mock provider: random legal action, no model was called.';
    for (const pace of [0.3, 0.6, 1]) {
      expect(typedSoFar(text, '12:4', { key: '12:3', at: 0 }, 15000 * pace, pace), `pace ${pace}`).toBe(0);
      expect(typedSoFar(text, '13:3', { key: '12:3', at: 0 }, 15000 * pace, pace), `pace ${pace}`).toBe(0);
    }
  });

  it('shows a reason whole on a remount long after it finished typing, not retyped', () => {
    for (const chars of [16, 120, 600]) {
      const text = 'y'.repeat(chars);
      for (const pace of [0.3, 1]) {
        const done = chars * typingMs(chars, pace);
        expect(typedSoFar(text, '5:2', { key: '5:2', at: 0 }, done + 30000, pace), `${chars} chars at pace ${pace}`).toBe(chars + 1);
        expect(typedSoFar(text, '5:2', { key: '5:2', at: 0 }, 3 * 3600e3, pace)).toBe(chars + 1);
      }
    }
  });
});
