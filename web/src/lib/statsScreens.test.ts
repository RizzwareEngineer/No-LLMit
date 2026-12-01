import { describe, expect, it } from 'vitest';
import { ABOUT_SCREENS, CARD_SCREENS, END_SCREEN, SCREENS, backOf, fromCard, isAboutScreen } from './statsScreens';
import { GOOD_TO_KNOW } from './aboutSteps';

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

describe('the screens after Stats', () => {
  it('are About and then Good to know, one gesture each, before the screens only a card opens', () => {
    expect(SCREENS.slice(0, 3)).toEqual(['stats', 'about', GOOD_TO_KNOW]);
    expect(ABOUT_SCREENS).toEqual(['about', GOOD_TO_KNOW]);
    expect(SCREENS.indexOf(END_SCREEN)).toBeLessThan(Math.min(...CARD_SCREENS.map(id => SCREENS.indexOf(id as typeof SCREENS[number]))));
  });

  it('end the paging at Good to know, not at About', () => {
    expect(END_SCREEN).toBe(GOOD_TO_KNOW);
  });

  it('both count as About, and nothing else does', () => {
    expect(SCREENS.filter(isAboutScreen)).toEqual(['about', GOOD_TO_KNOW]);
    expect(isAboutScreen('phone-race')).toBe(false);
    expect(fromCard(backOf(GOOD_TO_KNOW), 1)).toEqual({ overview: false, then: null });
  });
});
