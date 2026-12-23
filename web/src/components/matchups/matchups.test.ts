import { describe, expect, it } from 'vitest';
import { type ModelStats, noHandsRow } from '@/lib/stats';
import { LOSS, MUTED_RGBA, TEXT_RGB, WIN } from '@/lib/tokens';
import { bestOpponent, matchupsOf, nextPlace } from './matchups';

const BB = 10;
type Vs = Record<string, [hands: number, chips: number, pots?: number | null]>;
const model = (name: string, hands: number, bb100: number, vs: Vs): ModelStats => ({
  ...noHandsRow(name), hands, bb100, vs: Object.fromEntries(Object.entries(vs).map(([other, [together, net_chips, pots = null]]) => [other, { hands: together, net_chips, pots }])),
});
const A = model('A', 900, 30, { B: [400, 1600, 12], C: [50, -200, 1], D: [200, 0, 0] });
const B = model('B', 800, -10, { A: [400, -1600, 12] });
const C = model('C', 60, 5, { A: [50, 200, 1] });
const D = model('D', 700, 1, { A: [200, 0, 0] });
const FIELD = [A, B, C, D];
const table = matchupsOf(FIELD, BB);
const cell = (row: string, col: string) => table.find(r => r.name === row)!.cells.find(c => c.col === col)!;

describe('a cell of Matchups', () => {
  it('ahead: the win rate in full, the hands and the pots, on the win colour', () => {
    expect(cell('A', 'B')).toMatchObject({
      spoken: '+40.0 bb/100 vs B over 400 hands together, 12 pots', title: 'A +40.0 bb/100 vs B, 400 hands together', color: TEXT_RGB,
      background: `color-mix(in srgb, ${WIN} 58.0%, transparent)`, met: { bb: 40, hands: 400, chips: 1600, pots: 12, few: false },
    });
  });

  it('behind: the same pair from the other side, on the loss colour', () => {
    expect(cell('B', 'A')).toMatchObject({ spoken: '−40.0 bb/100 vs A over 400 hands together, 12 pots', background: `color-mix(in srgb, ${LOSS} 58.0%, transparent)` });
  });

  it('even: no sign, the faintest tint, and no word of pots where none was shared', () => {
    expect(cell('A', 'D')).toMatchObject({ spoken: '0.0 bb/100 vs D over 200 hands together', background: `color-mix(in srgb, ${LOSS} 8.0%, transparent)` });
  });

  it('too few hands: muted, on a paler tint, and no measure for the others', () => {
    expect(cell('A', 'C')).toMatchObject({ spoken: '−40.0 bb/100 vs C over 50 hands together, 1 pot', color: MUTED_RGBA, background: `color-mix(in srgb, ${LOSS} 23.2%, transparent)`, met: { few: true } });
    const wild = matchupsOf([model('X', 900, 0, { Y: [400, 1600], Z: [2, 5000] }), model('Y', 900, 0, {}), model('Z', 900, 0, {})], BB);
    expect(wild.find(r => r.name === 'X')!.cells.find(c => c.col === 'Y')!.background).toContain('58.0%');
  });

  it('a model against itself says nothing', () => {
    expect(cell('A', 'A')).toMatchObject({ itself: true, met: null, spoken: null });
  });

  it('two that never sat together, also where one of them never sat at the table', () => {
    expect(cell('B', 'C')).toMatchObject({ met: null, spoken: 'B and C never sat together' });
    const alone = matchupsOf([A, noHandsRow('N')], BB, ['A', 'N']);
    expect(alone.map(r => r.name)).toEqual(['A', 'N']);
    expect(alone.flatMap(r => r.cells).filter(c => !c.itself).map(c => c.spoken)).toEqual(['A and N never sat together', 'N and A never sat together']);
    expect(alone.map(r => r.total.none)).toEqual([true, true]);
  });
});

describe('the rows of Matchups', () => {
  it('run from the best total to the worst, those without one last, and the columns in the same order', () => {
    expect(table.map(r => [r.name, r.total.bb])).toEqual([['A', 30], ['C', 5], ['D', 1], ['B', -10]]);
    expect(table[0].cells.map(c => c.col)).toEqual(['A', 'C', 'D', 'B']);
  });

  it('count only the models shown in a total', () => {
    const [a] = matchupsOf([A, B], BB);
    expect(a.total).toMatchObject({ hands: 400, spoken: 'A +17.8 bb/100 against the models shown, over 900 hands played' });
  });

  it('mark a total on few hands, and a model that joins the seated ones', () => {
    expect(table.map(r => r.total.few)).toEqual([false, true, false, false]);
    expect(matchupsOf(FIELD, BB, ['A', 'B']).filter(r => r.joins).map(r => r.name)).toEqual(['C', 'D']);
    expect(table.some(r => r.joins)).toBe(false);
  });

  it('name the best opponent by the pairs with enough hands', () => {
    expect(bestOpponent(table[0])).toBe('B');
    expect(bestOpponent(table[1])).toBeUndefined();
    expect(bestOpponent(undefined)).toBeUndefined();
  });
});

describe('the arrow keys in Matchups', () => {
  it('go to the next cell, over a model against itself, and stop at the edge', () => {
    expect(nextPlace('ArrowRight', 0, 1, 4)).toEqual({ row: 0, col: 2 });
    expect(nextPlace('ArrowRight', 1, 0, 4)).toEqual({ row: 1, col: 2 });
    expect(nextPlace('ArrowDown', 1, 2, 4)).toEqual({ row: 3, col: 2 });
    expect(nextPlace('ArrowUp', 1, 0, 4)).toBeNull();
    expect(nextPlace('ArrowRight', 2, 3, 4)).toBeNull();
    expect(nextPlace('Enter', 0, 1, 4)).toBeNull();
  });
});
