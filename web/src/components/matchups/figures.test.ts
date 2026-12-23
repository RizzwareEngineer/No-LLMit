import { describe, expect, it } from 'vitest';
import { noHandsRow } from '@/lib/stats';
import { changedFigures, figuresOf } from './figures';
import { matchupsOf } from './matchups';

const rows = matchupsOf([
  { ...noHandsRow('A'), hands: 500, bb100: 1234.5, vs: { B: { hands: 500, net_chips: 61725, pots: 9 } } },
  { ...noHandsRow('B'), hands: 500, bb100: -1234.5, vs: { A: { hands: 500, net_chips: -61725, pots: 9 } } },
  noHandsRow('C'),
], 10);

describe('the figures of Matchups', () => {
  it('stand for each pair that met and each total, short enough for their room', () => {
    expect(figuresOf(rows, 90, 14, { room: 64, text: 14 })).toEqual({ 'A|B': '+1,234.5', 'B|A': '−1,234.5', 'A|': '+1,234.5', 'B|': '−1,234.5' });
    expect(figuresOf(rows, 46, 14)).toEqual({ 'A|B': '+1.2k', 'B|A': '−1.2k' });
  });

  it('flash where a figure reads otherwise than before, not where one comes or goes', () => {
    expect([...changedFigures({ a: '1', b: '2', c: '3' }, { a: '1', b: '5', d: '4' })]).toEqual(['b']);
  });
});
