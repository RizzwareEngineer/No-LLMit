import { describe, expect, it } from 'vitest';
import { formatAmount } from './amounts';
import { type ModelStats, bb100Among, bb100Of, diffValues, leaderBy, sameValues } from './stats';
import { formatDuration, zonedHourToday } from './time';
import { handsTogetherAt, lastAtOrBefore, matchupsAt, parse, playedAt, profilesAt } from './timeline';

const model = (m: Partial<ModelStats>) => m as ModelStats;

describe('the stats math', () => {
  it('diffs the changed shared keys only, new minus old', () => {
    const d = diffValues({ a: 1, b: 2, c: 3 }, { a: 1, b: 5, c: 1, d: 9 });
    expect(d.size).toBe(2);
    expect(d.get('b')).toBe(3);
    expect(d.get('c')).toBe(-2);
    expect(d.has('d')).toBe(false);
    expect(diffValues({}, { a: 1 }).size, 'a first snapshot changes nothing').toBe(0);
  });

  it('tells same values from different ones', () => {
    expect(sameValues({ a: 1 }, { a: 1 })).toBe(true);
    expect(sameValues({ a: 1 }, { a: 1, b: 2 })).toBe(false);
    expect(sameValues({ a: 1 }, { a: 2 })).toBe(false);
  });

  it('computes bb100Of, bb100Among and leaderBy', () => {
    expect(bb100Of(500, 10, 200)).toBe(25);
    expect(bb100Of(5, 10, 0)).toBeNull();
    const vs = { B: { pots: 3, net_chips: 300, hands: 100 }, C: { pots: 1, net_chips: -100, hands: 300 }, D: { pots: 1, net_chips: 900, hands: 10 } };
    const among = bb100Among(model({ name: 'A', vs }), new Set(['A', 'B', 'C']), 10);
    expect([among.hands, among.net, among.bb100], 'the shown opponents only, weighted by hands together').toEqual([400, 200, 5]);
    expect(leaderBy([{ hands: 600, bb100: 2 }, { hands: 499, bb100: 9 }, { hands: 500, bb100: 5 }])?.bb100, 'MIN_HANDS, then bb/100').toBe(5);
    expect(leaderBy([{ hands: 10, bb100: 1 }])).toBeNull();
  });
});

describe('the replay timeline', () => {
  it('answers lastAtOrBefore, playedAt, handsTogetherAt, matchupsAt and profilesAt', () => {
    expect([24, 50, 99].map(h => lastAtOrBefore([25, 50, 75], h))).toEqual([-1, 1, 2]);
    const tl = parse({
      hands: 50, models: ['A', 'B'],
      profiles: { fields: ['hand', 'model', 'hands', 'bb100', 'vpip', 'pfr', 'af'], rows: [[25, 0, 25, 10, 0.5, 0.2, 1], [50, 0, 50, 20, 0.5, 0.2, 1], [50, 1, 10, -5, 0.3, 0.1, null]] },
      matchups: { fields: ['hand', 'a', 'b', 'chips'], rows: [[3, 0, 1, 40], [40, 0, 1, -15]] },
      lineups: [[1, 0], [3, 0, 1], [10, 0], [41, 0, 1]],
    });
    expect([playedAt(tl, 'A', 25), playedAt(tl, 'B', 25), playedAt(tl, 'B', 45)], 'exact on snapshots, linear between').toEqual([25, 0, 8]);
    expect([2, 5, 20, 50].map(h => handsTogetherAt(tl, 'A', 'B', h)), 'the runs both were dealt in, cut at the hand').toEqual([0, 3, 7, 17]);
    const at = (h: number) => matchupsAt(tl, [model({ name: 'A' }), model({ name: 'B' })], h);
    expect('B' in at(2)[0].vs).toBe(false);
    expect(at(39)[0].vs.B.net_chips).toBe(40);
    expect(at(39)[0].vs.B.hands).toBe(7);
    expect(at(40)[1].vs.A.net_chips, 'running pair sums both ways, with hands together').toBe(-25);
    const live = model({ name: 'A', cumulative_bb: [[50, 9]], three_bet: 0.1, aiev_bb100: 7, bb100_ci: [1, 2] });
    const [row] = profilesAt(tl, [live], 0).shown;
    expect([row.hands, row.bb100, row.three_bet, row.aiev_bb100, row.bb100_ci], "only the snapshot's figures, the rest null").toEqual([25, 10, null, null, null]);
  });
});

describe('the table amounts', () => {
  it('show chips whole, big blinds with one decimal under 100 BB and whole from 100', () => {
    expect(formatAmount(1234, null)).toBe('1,234');
    expect(formatAmount(55, 10)).toBe('5.5 BB');
    expect(formatAmount(10, 10)).toBe('1 BB');
    expect(formatAmount(1234, 10)).toBe('123 BB');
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
