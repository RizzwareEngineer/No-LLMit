import { describe, expect, it } from 'vitest';
import { SCREENS, TILES, backOf, fromCard } from './statsScreens';

describe('paging from an opened stats card', () => {
  it('goes from a card to the overview, then on down or stopping up, and leaves the overview and About to the ordinary paging', () => {
    for (const id of TILES) expect(backOf(id), id).toBe('overview');
    for (const id of SCREENS) expect(backOf(id), id).toBeUndefined();
    expect(fromCard('overview', 1)).toEqual({ overview: true, then: 1 });
    expect(fromCard('overview', -1)).toEqual({ overview: true, then: null });
    expect(fromCard(undefined, 1)).toEqual({ overview: false, then: null });
    expect(fromCard(backOf('about'), -1)).toEqual({ overview: false, then: null });
  });
});
