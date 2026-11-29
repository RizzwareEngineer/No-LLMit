import { describe, expect, it } from 'vitest';
import { CARD_SCREENS, SCREENS, backOf, fromCard } from './statsScreens';

describe('paging from an opened stats card', () => {
  it('marks every card screen, and only those, to go back to the overview', () => {
    for (const id of SCREENS) expect(backOf(id), id).toBe(CARD_SCREENS.includes(id) ? 'overview' : undefined);
    expect(CARD_SCREENS.every(id => SCREENS.includes(id as typeof SCREENS[number]))).toBe(true);
  });

  it('goes down from a card to the overview and on to the next screen (About)', () => {
    expect(fromCard('overview', 1)).toEqual({ overview: true, then: 1 });
  });

  it('goes up from a card to the overview and stops there', () => {
    expect(fromCard('overview', -1)).toEqual({ overview: true, then: null });
  });

  it('leaves the overview and About to the ordinary paging', () => {
    expect(fromCard(undefined, 1)).toEqual({ overview: false, then: null });
    expect(fromCard(backOf('about'), -1)).toEqual({ overview: false, then: null });
  });
});
