import { describe, expect, it } from 'vitest';
import { elapsedClock, formatDuration } from './time';

describe("the session's clock", () => {
  it('reads whole hours, minutes and seconds since the game started, two digits each, past a day too', () => {
    expect(elapsedClock(0, 0)).toBe('00:00:00');
    expect(elapsedClock(1_000, 61_000)).toBe('00:01:00');
    expect(elapsedClock(1_000, 60_999)).toBe('00:00:59');
    expect(elapsedClock(0, 3_599_999)).toBe('00:59:59');
    expect(elapsedClock(0, 3_600_000)).toBe('01:00:00');
    expect(elapsedClock(0, (49 * 3600 + 7 * 60 + 5) * 1000)).toBe('49:07:05');
    expect(elapsedClock(500, 1_499)).toBe('00:00:00');
    expect(elapsedClock(500, 1_500)).toBe('00:00:01');
    expect(elapsedClock(10_000, 5_000)).toBe('00:00:00');
  });
});

describe('a duration', () => {
  it('reads in hours and minutes, and under a minute in words', () => {
    expect([59_999, 60_000, 3_599_999, 3_600_000, 22_320_000].map(formatDuration)).toEqual(['under a minute', '1m', '59m', '1h 0m', '6h 12m']);
  });
});
