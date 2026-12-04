import { describe, expect, it } from 'vitest';
import { elapsedClock, formatDuration, zonedHourToday } from './time';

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

describe("the table's hours", () => {
  it("put the table's hour today in its own zone, whatever the UTC date, and format a duration", () => {
    const cases: [number, string, string, string][] = [
      [9, 'America/New_York', '2026-11-13T15:00:00.567Z', '2026-11-13T14:00:00.000Z'],
      [9, 'America/New_York', '2026-11-14T03:00:00Z', '2026-11-13T14:00:00.000Z'],
      [21, 'America/New_York', '2026-07-01T12:00:00Z', '2026-07-02T01:00:00.000Z'],
      [24, 'America/New_York', '2026-11-13T15:00:00Z', '2026-11-14T05:00:00.000Z'],
      [9, 'Asia/Kolkata', '2026-11-13T20:00:00Z', '2026-11-14T03:30:00.000Z'],
    ];
    for (const [hour, zone, now, want] of cases) expect(zonedHourToday(hour, zone, new Date(now)).toISOString(), `${hour}:00 ${zone} at ${now}`).toBe(want);
    expect([59_999, 60_000, 3_599_999, 3_600_000, 22_320_000].map(formatDuration)).toEqual(['under a minute', '1m', '59m', '1h 0m', '6h 12m']);
  });
});
