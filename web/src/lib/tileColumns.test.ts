import { describe, expect, it } from 'vitest';
import { TILE_CORE, TILE_MORE, TILE_ROOMY, roomyOnly, tileColumns } from './tileColumns';

const CARD = ['hands', 'bb100', 'aiev_bb100', 'vpip', 'pfr', 'three_bet', 'af', 'cbet', 'fold_to_cbet', 'wtsd', 'wsd', 'fold_when_check_free', 'miss_rate'].map(key => ({ key }));

describe("the Profiles tile's columns", () => {
  it("are the card's columns, in the card's order", () => {
    const keys = tileColumns(CARD).map(c => c.key);
    expect(keys).toEqual(['hands', 'bb100', 'vpip', 'pfr', 'three_bet', 'af', 'cbet']);
    const at = keys.map(k => CARD.findIndex(c => c.key === k));
    expect(at).toEqual([...at].sort((a, b) => a - b));
  });

  it('keep the four core columns always and show the others only when the tile is roomy', () => {
    expect(TILE_CORE.every(k => !roomyOnly(k))).toBe(true);
    expect(TILE_MORE.every(k => roomyOnly(k))).toBe(true);
    expect(TILE_ROOMY).toMatch(/^@max-\[[\d.]+rem\]:hidden$/);
  });
});
