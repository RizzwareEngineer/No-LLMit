import { describe, expect, it } from 'vitest';
import { RACE_START, type Race, markLook, raceStep } from './race';

const runner = (name: string, was: number, is: number, visible = true) => ({ name, line: [[0, was], [10, is]] as [number, number][], visible });
const started = (...names: string[]): Race => ({ ...RACE_START, order: names });

describe('raceStep', () => {
  it('sorts the models by value without calling it an overtake at the start', () => {
    const race = raceStep(RACE_START, [runner('B', 0, 2), runner('A', 0, 5)], 0, 1);
    expect(race.order).toEqual(['A', 'B']);
    expect(race.overtakes).toEqual([]);
  });

  it('says who passes whom, whether that is for the lead, and marks where the lines cross', () => {
    const race = raceStep(started('A', 'B', 'C'), [runner('A', 5, 5), runner('B', 0, 10), runner('C', 0, 0)], 0, 7);
    expect(race.order).toEqual(['B', 'A', 'C']);
    expect(race.overtakes).toEqual([{ winner: 'B', loser: 'A', lead: true, visible: true }]);
    expect(race.mark).toEqual({ winner: 'B', hand: 5, value: 5, at: 7 });
  });

  it('is no new lead when the pass is for a lower place', () => {
    const race = raceStep(started('A', 'B', 'C'), [runner('A', 9, 9), runner('B', 1, 1), runner('C', 0, 2)], 0, 7);
    expect(race.overtakes).toEqual([{ winner: 'C', loser: 'B', lead: false, visible: true }]);
  });

  it('gives the lead once when one model passes two', () => {
    const { overtakes } = raceStep(started('A', 'B', 'C'), [runner('A', 5, 5), runner('B', 4, 4), runner('C', 0, 10)], 0, 7);
    expect(overtakes.map(o => [o.winner, o.loser, o.lead])).toEqual([['C', 'B', false], ['C', 'A', true]]);
  });

  it('waits until the lines stand apart by the margin', () => {
    const was = started('A', 'B');
    expect(raceStep(was, [runner('A', 5, 5), runner('B', 0, 5.4)], 0.5, 7)).toBe(was);
    expect(raceStep(was, [runner('A', 5, 5), runner('B', 0, 5.6)], 0.5, 7).order).toEqual(['B', 'A']);
  });

  it('marks nothing where a line cannot be seen, right after another mark or for the same two models', () => {
    const passing = [runner('A', 5, 5), runner('B', 0, 10)];
    expect(raceStep(started('A', 'B'), [passing[0], { ...passing[1], visible: false }], 0, 7).mark).toBeNull();
    const other = { winner: 'C', hand: 1, value: 1, at: 5 };
    expect(raceStep({ ...started('A', 'B'), mark: other }, passing, 0, 7).mark).toBe(other);
    expect(raceStep({ ...started('A', 'B'), markedAt: { 'A|B': 1 } }, passing, 0, 7).mark).toBeNull();
    expect(raceStep({ ...started('A', 'B'), markedAt: { 'A|B': 1 } }, passing, 0, 14).mark?.winner).toBe('B');
  });

  it('only sorts outside a replay, and takes the mark away', () => {
    const mark = { winner: 'A', hand: 1, value: 1, at: 5 };
    const race = raceStep({ ...started('A', 'B'), mark }, [runner('A', 5, 5), runner('B', 0, 10)], 0, null);
    expect(race).toEqual({ ...started('B', 'A'), mark: null });
  });

  it('gives the same race back when nothing changes, with one model and with none', () => {
    const one = started('A');
    expect(raceStep(one, [runner('A', 0, 5)], 0, 3)).toBe(one);
    expect(raceStep(RACE_START, [], 0, 3)).toBe(RACE_START);
    expect(raceStep(one, [], 0, 3).order).toEqual([]);
  });
});

describe('markLook', () => {
  const mark = { winner: 'A', hand: 1, value: 1, at: 10 };

  it('glows for a moment and fades out over four seconds', () => {
    expect([10, 10.6, 11.5].map(t => markLook(mark, t).glow)).toEqual([0, 1, 0]);
    expect([10, 12, 14].map(t => markLook(mark, t).opacity)).toEqual([1, 0.5, 0]);
  });

  it('is nothing without a mark', () => {
    expect(markLook(null, 3)).toEqual({ glow: 0, opacity: 0 });
  });
});
