import { describe, expect, it } from 'vitest';
import { TILE_CORE, tileColumns } from './tileColumns';

const CARD = ['hands', 'bb100', 'aiev_bb100', 'vpip', 'pfr', 'three_bet', 'af', 'cbet', 'fold_to_cbet', 'wtsd', 'wsd', 'fold_when_check_free', 'miss_rate'].map(key => ({ key }));

describe("the Profiles tile's columns", () => {
  it('are the four it has always had: Hands, VPIP, PFR and AF, in the card order', () => {
    expect(tileColumns(CARD).map(c => c.key)).toEqual(['hands', 'vpip', 'pfr', 'af']);
    expect([...TILE_CORE]).toEqual(['hands', 'vpip', 'pfr', 'af']);
  });

  it('leave every other column to the opened card', () => {
    const tile = new Set(tileColumns(CARD).map(c => c.key));
    expect(CARD.filter(c => !tile.has(c.key)).map(c => c.key)).toContain('bb100');
    expect(CARD.length - tile.size).toBe(9);
  });
});
