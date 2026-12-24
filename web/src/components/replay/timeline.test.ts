import { describe, expect, it } from 'vitest';
import { type ModelStats, noHandsRow } from '@/lib/stats';
import { type Timeline, crossing, handsAt, lastAtOrBefore, matchupsAt, onTable, parse, playedAt, profilesAt, replayable, sampleAt } from './timeline';

const model = (m: Partial<ModelStats>) => ({ cumulative_bb: [[0, 0]], ...m }) as ModelStats;

const defaults = {
  generated_at: '', profile_step: 0, tables: [], lineup_tables: [],
  table_matchups: { fields: ['hand', 'table', 'a', 'b', 'chips'], rows: [] }, table_nets: { fields: ['hand', 'table', 'model', 'chips'], rows: [] },
};

const base = {
  ...defaults,
  models: ['A', 'B', 'C'],
  profiles: { fields: ['hand', 'model', 'hands', 'bb100', 'vpip', 'pfr', 'af'], rows: [] },
  matchups: { fields: ['hand', 'a', 'b', 'chips'], rows: [] },
  tables: ['1-2-200bb', '5-10-200bb'],
};

describe('lineups kept per table', () => {
  const tl = parse({
    ...base,
    hands: 12,
    lineups: [[1, 0, 1], [2, 0, 2], [7, 0, 1, 2], [10, 1, 2]],
    lineup_tables: [0, 1, 0, -1],
    hand_tables: [0, 1, 0, 1, 0, 1, 0, 0, 1, -1, 0, 1],
  });

  it('runs each row until the next row of its own table', () => {
    expect(tl.lineups.map(r => [r.from, r.to, r.table])).toEqual([[1, 6, 0], [2, Infinity, 1], [7, Infinity, 0], [10, Infinity, -1]]);
  });

  it("counts only the hands dealt at the row's table", () => {
    expect([3, 6, 12].map(h => handsAt(tl, ['A'], h, 0))).toEqual([2, 3, 6]);
    expect([3, 6, 12].map(h => handsAt(tl, ['A'], h, 1))).toEqual([1, 3, 5]);
    expect(handsAt(tl, ['B'], 12, -1)).toBe(1);
    expect([6, 12].map(h => handsAt(tl, ['A', 'B'], h))).toEqual([3, 6]);
    expect([6, 12].map(h => handsAt(tl, ['A', 'C'], h))).toEqual([3, 8]);
    expect(handsAt(tl, ['B', 'C'], 12, 0)).toBe(3);
    expect(handsAt(tl, ['B', 'C'], 12)).toBe(4);
  });

  it('counts a hand at no table in all tables and in no single one', () => {
    const some = parse({ ...base, hands: 6, lineups: [[1, 0, 1], [2, 0, 1], [3, 0, 1]], lineup_tables: [1, -1, 0], hand_tables: [1, -1, 0, 1, -1, -1] });
    expect(handsAt(some, ['A', 'B'], 6)).toBe(6);
    expect([0, 1].map(table => handsAt(some, ['A', 'B'], 6, table))).toEqual([1, 2]);
    const rows = [model({ name: 'A' }), model({ name: 'B' })];
    expect(matchupsAt(some, rows, 6)[0].vs.B.hands).toBe(6);
    expect(some.tables.map(key => matchupsAt(some, rows, 6, { key, bigBlind: 10 })[0].hands)).toEqual([1, 2]);
  });
});

describe('the timeline shape check', () => {
  const whole = { ...base, hands: 2, lineups: [[1, 0, 1]], lineup_tables: [0], hand_tables: [0, 0] };
  const read = ['hands', 'models', 'profile_step', 'profiles', 'matchups', 'lineups', 'tables', 'lineup_tables', 'hand_tables', 'table_matchups', 'table_nets'] as const;
  const shape = 'timeline: unexpected shape';

  it('parses a whole payload', () => {
    expect(parse(whole).lineups.map(r => [r.from, r.table, r.hands])).toEqual([[1, 0, [1, 2]]]);
  });

  it.each(read)('throws when %s is missing or null', field => {
    expect(() => parse(Object.fromEntries(Object.entries(whole).filter(([k]) => k !== field)) as never)).toThrow(shape);
    expect(() => parse({ ...whole, [field]: null } as never)).toThrow(shape);
  });

  it.each(['profiles', 'matchups', 'table_matchups', 'table_nets'] as const)('throws when %s has no fields or no rows', field => {
    expect(() => parse({ ...whole, [field]: { fields: whole[field].fields } } as never)).toThrow(shape);
    expect(() => parse({ ...whole, [field]: { rows: [] } } as never)).toThrow(shape);
  });

  it('throws when lineup_tables does not name a table for every lineup', () => {
    expect(() => parse({ ...whole, lineup_tables: [] })).toThrow(shape);
  });

  it.each([['a string', '00'], ['shorter than hands', [0]], ['longer than hands', [0, 0, 0]]])('throws when hand_tables is %s', (_, hand_tables) => {
    expect(() => parse({ ...whole, hand_tables } as never)).toThrow(shape);
  });

  it('parses a timeline with no hands yet, which cannot be replayed', () => {
    const empty = parse({ ...whole, hands: 0, models: [], lineups: [], lineup_tables: [], hand_tables: [] });
    expect([replayable(null), replayable(empty), replayable(parse(whole))]).toEqual([false, false, true]);
  });
});

describe('the replay timeline', () => {
  it('answers lastAtOrBefore, playedAt, handsAt, matchupsAt and profilesAt', () => {
    expect([24, 50, 99].map(h => lastAtOrBefore([25, 50, 75], h))).toEqual([-1, 1, 2]);
    const tl = parse({
      ...defaults,
      hands: 50, models: ['A', 'B'],
      profiles: { fields: ['hand', 'model', 'hands', 'bb100', 'vpip', 'pfr', 'af'], rows: [[25, 0, 25, 10, 0.5, 0.2, 1], [50, 0, 50, 20, 0.5, 0.2, 1], [50, 1, 10, -5, 0.3, 0.1, null]] },
      matchups: { fields: ['hand', 'a', 'b', 'chips'], rows: [[3, 0, 1, 40], [40, 0, 1, -15]] },
      lineups: [[1, 0], [3, 0, 1], [10, 0], [41, 0, 1]], lineup_tables: [-1, -1, -1, -1],
      hand_tables: Array<number>(50).fill(-1),
    });
    expect([playedAt(tl, 'A', 25), playedAt(tl, 'B', 25), playedAt(tl, 'B', 45)], 'exact on snapshots, linear between').toEqual([25, 0, 8]);
    expect([2, 5, 20, 50].map(h => handsAt(tl, ['A', 'B'], h)), 'the runs both were dealt in, cut at the hand').toEqual([0, 3, 7, 17]);
    const at = (h: number) => matchupsAt(tl, [model({ name: 'A' }), model({ name: 'B' })], h);
    expect('B' in at(2)[0].vs).toBe(false);
    expect(at(39)[0].vs.B.net_chips).toBe(40);
    expect(at(39)[0].vs.B.hands).toBe(7);
    expect(at(39)[0].vs.B.pots, 'the timeline holds no pot counts, so pots is unknown').toBeNull();
    expect(at(40)[1].vs.A.net_chips, 'running pair sums both ways, with hands together').toBe(-25);
    const live = model({ name: 'A', cumulative_bb: [[50, 9]], three_bet: 0.1, aiev_bb100: 7, bb100_ci: [1, 2] });
    const [row] = profilesAt(tl, [live], 0).shown;
    expect([row.hands, row.bb100, row.three_bet, row.aiev_bb100, row.bb100_ci], "only the snapshot's figures, the rest null").toEqual([25, 10, null, null, null]);
  });
});

describe('the replay timeline of one table', () => {
  const tl = parse({
    ...defaults,
    hands: 40, models: ['A', 'B', 'C'],
    profiles: { fields: ['hand', 'model', 'hands', 'bb100', 'vpip', 'pfr', 'af'], rows: [[40, 0, 40, 5, 0.5, 0.2, 1], [40, 1, 30, -5, 0.5, 0.2, 1], [40, 2, 20, 1, 0.5, 0.2, 1]] },
    matchups: { fields: ['hand', 'a', 'b', 'chips'], rows: [[10, 0, 1, 100], [30, 0, 2, 60]] },
    lineups: [[1, 0, 1], [11, 0, 2], [21, 0, 1, 2], [31, 0, 1]],
    tables: ['1-2-200bb', '5-10-200bb'], lineup_tables: [0, 1, 0, 1],
    hand_tables: [0, 1, 0, 1].flatMap(t => Array<number>(10).fill(t)),
    table_matchups: { fields: ['hand', 'table', 'a', 'b', 'chips'], rows: [[10, 0, 0, 1, 100], [30, 1, 0, 2, 60]] },
    table_nets: { fields: ['hand', 'table', 'model', 'chips'], rows: [[10, 0, 0, 100], [10, 0, 1, -100], [30, 1, 0, 60], [30, 1, 2, -60]] },
  });
  const rows = [model({ name: 'A', cumulative_bb: [[0, 0], [40, 20]] }), model({ name: 'B', cumulative_bb: [[0, 0], [30, -6]] }), model({ name: 'C', cumulative_bb: [[0, 0], [20, 2]] })];

  it('counts only the hands, pairs and chips of that table, as of the hand, and a table it does not know yet as empty', () => {
    const [a, b, c] = matchupsAt(tl, rows, 25, { key: '1-2-200bb', bigBlind: 10 });
    expect([a.hands, b.hands, c.hands]).toEqual([15, 15, 5]);
    expect(a.vs.B, 'the timeline holds no pot counts, so pots is unknown').toEqual({ pots: null, net_chips: 100, hands: 15 });
    expect(a.vs.C).toEqual({ pots: null, net_chips: 0, hands: 5 });
    expect([a.bb100, b.bb100]).toEqual([(100 / 10 / 15) * 100, (-100 / 10 / 15) * 100]);
    const [a5] = matchupsAt(tl, rows, 40, { key: '5-10-200bb', bigBlind: 10 });
    expect([a5.hands, a5.vs.C.net_chips, a5.vs.B.hands, a5.net_chips]).toEqual([20, 60, 10, 60]);
    expect(matchupsAt(tl, rows, 40, { key: '25-50-200bb', bigBlind: 10 }).map(m => m.hands)).toEqual([0, 0, 0]);
  });

  it('gives All tables the bb/100 as of the hand, so the ranking and Total follow the replay', () => {
    const [a] = matchupsAt(tl, rows, 20);
    expect([a.hands, a.bb100]).toEqual([20, 50]);
    expect(handsAt(tl, ['A', 'B'], 40, 0)).toBe(20);
  });
});

describe('a table that a model has left', () => {
  const tl = parse({
    ...defaults,
    hands: 10, models: ['A', 'B', 'C', 'D'],
    profiles: base.profiles, matchups: base.matchups, tables: base.tables,
    lineups: [[1, 0, 1], [3, 0, 1, 2], [6, 0, 1], [9, 0, 3]], lineup_tables: [0, 0, 0, 1],
    hand_tables: [0, 0, 0, 0, 0, 0, 0, 0, 1, 1],
    table_matchups: { fields: ['hand', 'table', 'a', 'b', 'chips'], rows: [[2, 0, 0, 1, 30], [4, 0, 0, 2, 50], [5, 0, 0, 2, -10], [9, 1, 0, 3, 70]] },
    table_nets: { fields: ['hand', 'table', 'model', 'chips'], rows: [[2, 0, 0, 30], [2, 0, 1, -30], [4, 0, 0, 50], [4, 0, 2, -50], [5, 0, 0, -10], [5, 0, 2, 10], [9, 1, 0, 70], [9, 1, 3, -70]] },
  });
  const shown = [model({ name: 'A' }), model({ name: 'B' })];
  const at = (hand: number) => matchupsAt(tl, shown, hand, { key: '1-2-200bb', bigBlind: 2 });

  it('keeps it among the opponents of the models shown, from its first hand on, so a row adds up to its own result', () => {
    expect(at(2).map(m => Object.keys(m.vs))).toEqual([['B'], ['A']]);
    expect(at(4)[0].vs.C).toEqual({ pots: null, net_chips: 50, hands: 2 });
    for (const hand of [5, 6, 10]) {
      const [a, b] = at(hand);
      expect(a.vs.C, `hand ${hand}`).toEqual({ pots: null, net_chips: 40, hands: 3 });
      expect(b.vs.C, 'met, and no chips either way').toEqual({ pots: null, net_chips: 0, hands: 3 });
      expect([a, b].map(m => m.name)).toEqual(['A', 'B']);
      for (const m of [a, b]) expect(Object.values(m.vs).reduce((sum, v) => sum + v.net_chips, 0)).toBe(m.net_chips);
    }
  });

  it('lists nobody who sat only at another table, and nobody else under All tables', () => {
    expect(at(10).flatMap(m => Object.keys(m.vs)).includes('D')).toBe(false);
    expect(matchupsAt(tl, shown, 10).map(m => Object.keys(m.vs))).toEqual([['B'], ['A']]);
  });
});

describe('a replayed row', () => {
  const allTime: ModelStats = {
    name: 'A', model: 'a-1', hands: 99, net_chips: 99, bb100: 99, bb100_ci: [98, 99], aiev_bb100: 99, vpip: 99, pfr: 99, three_bet: 99, af: 99, cbet: 99, fold_to_cbet: 99,
    wtsd: 99, wsd: 99, fold_when_check_free: 99, miss_rate: 99, biggest_pot_won: 99, biggest_pot_lost: 99, by_position: { BB: { hands: 99, vpip: 99, pfr: 99, bb100: 99 } },
    cumulative_bb: [[0, 0], [99, 99]], cumulative_aiev_bb: [[0, 0], [99, 99]], vs: { B: { pots: 99, net_chips: 99, hands: 99 } },
  };
  const tl = parse({
    ...base, hands: 2, lineups: [[1, 0, 1]], lineup_tables: [0], hand_tables: [0, 0],
    profiles: { ...base.profiles, rows: [[2, 0, 2, 10, 0.5, 0.25, 1]] },
  });
  const KNOWN = { profile: Object.keys(tl.profiles[0].get('A')!), matchup: ['hands', 'net_chips', 'bb100', 'vs'] };
  const rows: [string, string[], ModelStats][] = [
    ['Profiles', KNOWN.profile, profilesAt(tl, [allTime], 0).shown[0]],
    ['Matchups of all tables', KNOWN.matchup, matchupsAt(tl, [allTime], 2)[0]],
    ['Matchups of one table', KNOWN.matchup, matchupsAt(tl, [allTime], 2, { key: '1-2-200bb', bigBlind: 2 })[0]],
    ['Matchups of a table it does not know', [], matchupsAt(tl, [allTime], 2, { key: '25-50-200bb', bigBlind: 50 })[0]],
  ];

  it.each(rows)('of %s holds no value of all time', (_, known, row) => {
    expect(row).toMatchObject({ name: 'A', model: 'a-1' });
    for (const [figure, value] of Object.entries(allTime).filter(([key]) => key !== 'name' && key !== 'model')) {
      const now = row[figure as keyof ModelStats];
      expect(now, figure).not.toEqual(value);
      if (!known.includes(figure)) expect(now, figure).toEqual(noHandsRow('A')[figure as keyof ModelStats]);
    }
  });
});

describe('onTable', () => {
  const tl = { hands: 50, snaps: [25, 50], profiles: [new Map([['A', { hands: 10 }]]), new Map([['A', { hands: 10 }], ['B', { hands: 20 }]])] } as unknown as Timeline;

  it("spreads a model's hands over a snapshot and stays flat while it sits out", () => {
    expect(onTable(tl, 'A', [[0, 0], [5, 1], [10, 2]], 10)).toEqual([[0, 0], [12.5, 1], [25, 2], [50, 2]]);
  });

  it('starts at the snapshot before the first hand', () => {
    expect(onTable(tl, 'B', [[0, 0], [20, 4]], 20)).toEqual([[25, 0], [50, 4]]);
  });
});

describe('crossing', () => {
  it('is where one line rises through another', () => {
    expect(crossing([[0, 0], [10, 10]], [[0, 5], [10, 5]], [0, 10])).toEqual([5, 5]);
  });

  it('is nothing when the lines never cross', () => {
    expect(crossing([[0, 0], [10, 1]], [[0, 5], [10, 5]], [0, 10])).toBeNull();
  });
});

describe('sampleAt on a sent point', () => {
  it('returns the point itself, so a half tenth prints as it does elsewhere', () => {
    expect(sampleAt([[0, -800], [200, 0.05]], [200])).toEqual([0.05]);
  });
});
