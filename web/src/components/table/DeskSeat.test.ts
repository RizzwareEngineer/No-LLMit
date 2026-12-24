import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import DeskSeat from './DeskSeat';

it('names the move that was just played, an all-in with a dash', () => {
  const player = { id: 'p', name: 'Kimi', stack: 100, status: 'active', currentBet: 0, isButton: false, position: 'BTN', winnings: 0, acted: true };
  const seat = { seat: 0, position: 'BTN', active: false, allIn: false, chance: undefined, win: undefined, hand: { number: 7, fillIn: false, cardsLandAt: undefined }, thinking: false };
  const drawn = (lastAction: string) => renderToStaticMarkup(createElement(DeskSeat, { ...seat, player: { ...player, lastAction } }));
  expect(drawn('ALL_IN')).toContain('>ALL-IN</div>');
  expect(drawn('CHECK')).toContain('>CHECK</div>');
});
