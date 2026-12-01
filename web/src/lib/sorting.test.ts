import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { ModelStats } from './stats';
import { DEFAULT_PROFILE_SORT, LOWER_IS_BETTER, PROFILE_KEYS, PROFILE_VALUES, type ProfileKey, ariaSortOf, matchupOrder, nextProfileSort, rankByWinnings, sortProfiles } from './sorting';

const row = (name: string, figures: Partial<Record<ProfileKey, number | null>>) => ({
  name, hands: 0, bb100: 0, aiev_bb100: null, vpip: 0, pfr: 0, three_bet: null, af: null, cbet: null, fold_to_cbet: null, wtsd: null, wsd: null,
  fold_when_check_free: null, miss_rate: null, ...figures,
}) as unknown as ModelStats;
const names = (ms: ModelStats[]) => ms.map(m => m.name);
const ROWS = [
  row('A', { hands: 900, bb100: 12.5, aiev_bb100: 3, vpip: 0.3, pfr: 0.2, three_bet: 0.05, af: 2, cbet: 0.6, fold_to_cbet: 0.4, wtsd: 0.3, wsd: 0.5, fold_when_check_free: 0.01, miss_rate: 0.002 }),
  row('B', { hands: 300, bb100: -40, aiev_bb100: -10, vpip: 0.5, pfr: 0.1, three_bet: 0.12, af: 0.8, cbet: 0.4, fold_to_cbet: 0.7, wtsd: 0.4, wsd: 0.45, fold_when_check_free: 0.2, miss_rate: 0.03 }),
  row('C', { hands: 1200, bb100: 30, aiev_bb100: 25, vpip: 0.2, pfr: 0.18, three_bet: 0.02, af: 3.5, cbet: 0.8, fold_to_cbet: 0.2, wtsd: 0.2, wsd: 0.6, fold_when_check_free: 0, miss_rate: 0 }),
  row('D', { hands: 40, bb100: 300, aiev_bb100: null, vpip: 0.9, pfr: 0.05, three_bet: null, af: null, cbet: null, fold_to_cbet: null, wtsd: null, wsd: null, fold_when_check_free: null, miss_rate: null }),
];

describe('the Profiles table', () => {
  it('is sorted by bb/100, highest first, by default', () => {
    expect(DEFAULT_PROFILE_SORT).toEqual({ key: 'bb100', desc: true });
    expect(names(sortProfiles(ROWS, DEFAULT_PROFILE_SORT))).toEqual(['D', 'C', 'A', 'B']);
  });

  it('says so on its header: bb/100 descending, every other sortable header none, and the tile marks none', () => {
    expect(ariaSortOf(DEFAULT_PROFILE_SORT, 'bb100', true)).toBe('descending');
    expect(ariaSortOf(DEFAULT_PROFILE_SORT, 'hands', true)).toBe('none');
    expect(ariaSortOf(DEFAULT_PROFILE_SORT, 'hands', false)).toBeUndefined();
    expect(ariaSortOf(DEFAULT_PROFILE_SORT, 'bb100', false)).toBe('descending');
    expect(ariaSortOf({ key: 'miss_rate', desc: false }, 'miss_rate', true)).toBe('ascending');
  });

  it('offers exactly these sort keys, each the figure its column shows', () => {
    expect(PROFILE_KEYS).toEqual(['hands', 'bb100', 'aiev_bb100', 'vpip', 'pfr', 'three_bet', 'af', 'cbet', 'fold_to_cbet', 'wtsd', 'wsd', 'fold_when_check_free', 'miss_rate']);
    for (const k of PROFILE_KEYS) expect(PROFILE_VALUES[k](ROWS[0]), k).toBe((ROWS[0] as unknown as Record<string, number>)[k]);
    expect(PROFILE_VALUES.miss_rate({ ...ROWS[0], miss_rate: undefined }), 'an engine without misses').toBeNull();
  });

  it("sorts by the column StatsTable's own header names, every one of them", () => {
    const src = readFileSync(new URL('../components/StatsTable.tsx', import.meta.url), 'utf8');
    const columns = [...src.matchAll(/\{ key: '(\w+)'[^}]*?value: PROFILE_VALUES\.(\w+)/g)].map(m => [m[1], m[2]]);
    expect(columns.map(([key]) => key).sort()).toEqual([...PROFILE_KEYS].sort());
    for (const [key, value] of columns) expect(value, key).toBe(key);
  });

  const order: Record<ProfileKey, [string[], string[]]> = {
    hands: [['C', 'A', 'B', 'D'], ['D', 'B', 'A', 'C']],
    bb100: [['D', 'C', 'A', 'B'], ['B', 'A', 'C', 'D']],
    aiev_bb100: [['C', 'A', 'B', 'D'], ['B', 'A', 'C', 'D']],
    vpip: [['D', 'B', 'A', 'C'], ['C', 'A', 'B', 'D']],
    pfr: [['A', 'C', 'B', 'D'], ['D', 'B', 'C', 'A']],
    three_bet: [['B', 'A', 'C', 'D'], ['C', 'A', 'B', 'D']],
    af: [['C', 'A', 'B', 'D'], ['B', 'A', 'C', 'D']],
    cbet: [['C', 'A', 'B', 'D'], ['B', 'A', 'C', 'D']],
    fold_to_cbet: [['B', 'A', 'C', 'D'], ['C', 'A', 'B', 'D']],
    wtsd: [['B', 'A', 'C', 'D'], ['C', 'A', 'B', 'D']],
    wsd: [['C', 'A', 'B', 'D'], ['B', 'A', 'C', 'D']],
    fold_when_check_free: [['B', 'A', 'C', 'D'], ['C', 'A', 'B', 'D']],
    miss_rate: [['B', 'A', 'C', 'D'], ['C', 'A', 'B', 'D']],
  };
  for (const key of Object.keys(order) as ProfileKey[]) {
    it(`sorts by ${key} both ways, the rows with nothing to count last either way`, () => {
      expect(names(sortProfiles(ROWS, { key, desc: true })), 'descending').toEqual(order[key][0]);
      expect(names(sortProfiles(ROWS, { key, desc: false })), 'ascending').toEqual(order[key][1]);
    });
  }

  it('sorts by bb/100 for a key it does not offer', () => {
    expect(names(sortProfiles(ROWS, { key: 'nope', desc: true }))).toEqual(['D', 'C', 'A', 'B']);
    expect(names(sortProfiles(ROWS, { key: 'constructor', desc: false }))).toEqual(['B', 'A', 'C', 'D']);
  });

  it('keeps the rows that tie in the order they came, and leaves its input as it was', () => {
    const tied = [row('X', { hands: 5 }), row('Y', { hands: 5 }), row('Z', { hands: 9 })];
    expect(names(sortProfiles(tied, { key: 'hands', desc: true }))).toEqual(['Z', 'X', 'Y']);
    expect(names(sortProfiles(tied, { key: 'hands', desc: false }))).toEqual(['X', 'Y', 'Z']);
    expect(names(tied)).toEqual(['X', 'Y', 'Z']);
  });

  it('puts a row with nothing to count after the others even when it comes first', () => {
    const first = [row('N', { af: null }), row('X', { af: 1 }), row('Y', { af: 2 }), row('M', { af: null }), row('Z', { af: 3 })];
    expect(names(sortProfiles(first, { key: 'af', desc: true }))).toEqual(['Z', 'Y', 'X', 'N', 'M']);
    expect(names(sortProfiles(first, { key: 'af', desc: false }))).toEqual(['X', 'Y', 'Z', 'N', 'M']);
  });

  it('puts every row with nothing to count last in a long shuffled table, both ways', () => {
    let seed = 3;
    const rnd = () => { seed = (seed * 1103515245 + 12345) % 2 ** 31; return seed / 2 ** 31; };
    const many = Array.from({ length: 80 }, (_, i) => row(`m${i}`, { af: rnd() < 0.4 ? null : Math.round(rnd() * 50) / 10 }));
    for (const desc of [true, false]) {
      const got = sortProfiles(many, { key: 'af', desc }).map(m => m.af);
      const valued = got.filter(v => v !== null) as number[];
      expect(got.slice(valued.length).every(v => v === null), `desc ${desc}`).toBe(true);
      expect(valued).toEqual([...valued].sort((a, b) => (desc ? b - a : a - b)));
    }
  });

  it('keeps two rows with nothing to count in the order they came', () => {
    const two = [row('X', { af: null }), row('Y', { af: null }), row('Z', { af: 1 })];
    expect(names(sortProfiles(two, { key: 'af', desc: true }))).toEqual(['Z', 'X', 'Y']);
    expect(names(sortProfiles(two, { key: 'af', desc: false }))).toEqual(['Z', 'X', 'Y']);
  });

  it('first sorts a column highest first, and a mistakes column lowest first', () => {
    expect(LOWER_IS_BETTER).toEqual(['fold_when_check_free', 'miss_rate']);
    for (const key of PROFILE_KEYS) expect(nextProfileSort(DEFAULT_PROFILE_SORT, key), key).toEqual(key === 'bb100' ? { key, desc: false } : { key, desc: !LOWER_IS_BETTER.includes(key) });
    expect(nextProfileSort(DEFAULT_PROFILE_SORT, 'miss_rate')).toEqual({ key: 'miss_rate', desc: false });
    expect(nextProfileSort(DEFAULT_PROFILE_SORT, 'hands')).toEqual({ key: 'hands', desc: true });
  });

  it('flips the direction on a second click of the same column, and back on a third', () => {
    const once = nextProfileSort(DEFAULT_PROFILE_SORT, 'vpip');
    const twice = nextProfileSort(once, 'vpip');
    expect([once, twice, nextProfileSort(twice, 'vpip')]).toEqual([{ key: 'vpip', desc: true }, { key: 'vpip', desc: false }, { key: 'vpip', desc: true }]);
    expect(nextProfileSort({ key: 'miss_rate', desc: false }, 'miss_rate')).toEqual({ key: 'miss_rate', desc: true });
  });

  it('goes back to bb/100 highest first from another column', () => {
    expect(nextProfileSort({ key: 'miss_rate', desc: false }, 'bb100')).toEqual(DEFAULT_PROFILE_SORT);
  });
});

describe('the Matchups grid', () => {
  it('orders its rows and columns by bb/100, highest first, and leaves its input as it was', () => {
    expect(names(matchupOrder(ROWS))).toEqual(['D', 'C', 'A', 'B']);
    expect(names(ROWS)).toEqual(['A', 'B', 'C', 'D']);
  });

  it('keeps models that tie in the order they came', () => {
    expect(names(matchupOrder([row('X', { hands: 5, bb100: 1 }), row('Y', { hands: 5, bb100: 1 }), row('Z', { hands: 5, bb100: 2 })]))).toEqual(['Z', 'X', 'Y']);
  });

  it('puts models with no hands after every model with hands, in seat order, whatever their bb/100', () => {
    const seats = ['Q', 'D', 'P', 'A', 'R', 'B'];
    const field = [row('R', { bb100: 50 }), row('A', ROWS[0]), row('P', { bb100: 0 }), row('B', ROWS[1]), row('Q', { bb100: -5 }), row('D', ROWS[3])];
    expect(names(matchupOrder(field, seats))).toEqual(['D', 'A', 'B', 'Q', 'P', 'R']);
  });

  it('keeps unseated models with no hands after the seated ones, in the order they came', () => {
    expect(names(matchupOrder([row('Z', {}), row('Y', {}), row('X', {}), row('W', { hands: 1, bb100: -9 })], ['X']))).toEqual(['W', 'X', 'Z', 'Y']);
  });

  it('keeps models with no hands in the order they came when no seats are given', () => {
    expect(names(matchupOrder([row('N', { bb100: 9 }), row('M', {}), row('C', ROWS[2])]))).toEqual(['C', 'N', 'M']);
  });
});

describe("this session's Profits & Losses", () => {
  it('ranks the seats by winnings, most first, a seat with none as zero', () => {
    const seats = [{ id: 'a', winnings: -20 }, { id: 'b', winnings: 50 }, { id: 'c', winnings: 0 }, { id: 'd', winnings: undefined as unknown as number }, { id: 'e', winnings: 5 }];
    expect(rankByWinnings(seats).map(s => s.id)).toEqual(['b', 'e', 'c', 'd', 'a']);
    expect(seats.map(s => s.id)).toEqual(['a', 'b', 'c', 'd', 'e']);
  });
});
