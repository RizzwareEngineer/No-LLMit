import { describe, expect, it } from 'vitest';
import { noHandsRow } from '@/lib/stats';
import type { Timeline } from '@/components/replay/timeline';
import { leaderAt } from './leaderAt';

const row = (name: string, hands: number, bb100: number, curve: [number, number][] = []) => ({ ...noHandsRow(name), hands, bb100, cumulative_bb: curve });
const models = [row('A', 1000, 5, [[0, 0], [500, 100], [1000, 50]]), row('B', 1000, 8, [[0, 0], [500, 10], [1000, 80]]), row('C', 499, 90)];
const profile = (hands: number) => ({ hands, bb100: 0, vpip: null, pfr: null, af: null });
const tl = {
  hands: 1000, step: 500, snaps: [500, 1000], pairs: [], lineups: [], tables: ['t'], tablePairs: [], tableNets: new Map(),
  profiles: [500, 1000].map(n => new Map(['A', 'B'].map(name => [name, profile(n)]))),
} as unknown as Timeline;

describe('the leader', () => {
  it('is the best model of all time with enough hands', () => {
    expect(leaderAt(null, models, null)?.m.name).toBe('B');
    expect(leaderAt(null, [], null)).toBeNull();
  });

  it('is the best model up to the hand of the replay, and nobody without its history or at its start', () => {
    expect(leaderAt(tl, models, 500)).toMatchObject({ m: { name: 'A' }, hands: 500, bb100: 20 });
    expect(leaderAt(null, models, 500)).toBeNull();
    expect(leaderAt(tl, models, 0)).toBeNull();
  });

  it('counts only the hands of the table asked for while the replay runs', () => {
    expect(leaderAt(tl, models, null, { key: 't', bigBlind: 10 })?.m.name).toBe('B');
    expect(leaderAt(tl, models, 1000, { key: 't', bigBlind: 10 })).toBeNull();
  });
});
