import { describe, expect, it } from 'vitest';
import { type ModelStats, noHandsRow } from '@/lib/stats';
import { LOSS, WIN } from '@/lib/tokens';
import { opponentRows, positionRows } from './rows';

const at = (hands: number, bb100: number) => ({ hands, vpip: 25, pfr: 12.5, bb100 }) as ModelStats['by_position'][string];
const m: ModelStats = {
  ...noHandsRow('A'),
  by_position: { XX: at(1, 0), BB: at(1200, -30), BTN: at(40, 12) },
  vs: { B: { hands: 9, net_chips: -1500, pots: null }, C: { hands: 9, net_chips: 200, pots: 1234 } },
};

describe('the tables of the details sheet', () => {
  it('list the positions in table order, an unknown one last', () => {
    const rows = positionRows(m);
    expect(rows.map(r => r.key)).toEqual(['BTN', 'BB', 'XX']);
    expect(rows[1]).toMatchObject({ name: 'BB', result: '−30.0', color: LOSS });
    expect(rows[1].figures[0]).toBe('1,200');
  });

  it('list the opponents from the most won to the most lost, a dash for unknown pots', () => {
    expect(opponentRows(m).map(r => [r.key, r.figures, r.color])).toEqual([['C', ['1,234'], WIN], ['B', ['—'], LOSS]]);
  });

  it('are empty for a model without hands', () => {
    expect([positionRows(noHandsRow('A')), opponentRows(noHandsRow('A'))]).toEqual([[], []]);
  });
});
