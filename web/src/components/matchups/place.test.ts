import { describe, expect, it } from 'vitest';
import { placeBeside } from './place';

const ROOM = { left: 8, top: 8, right: 792, bottom: 592 }, CARD = { width: 200, height: 60 };
const cell = (left: number, top: number, width = 40, height = 40) => ({ left, top, width, height, right: left + width, bottom: top + height });

describe('the place of the hover card', () => {
  it.each([
    ['above the cell, in its middle', cell(400, 300), { left: 320, top: 234 }],
    ['below it where there is no room above', cell(400, 20), { left: 320, top: 66 }],
    ['pushed in from the left edge', cell(10, 300), { left: 8, top: 234 }],
    ['pushed in from the right edge', cell(750, 300), { left: 592, top: 234 }],
    ['to the right of a cell as high as the card', cell(100, 10, 40, 580), { left: 146, top: 270 }],
    ['to its left where the right has no room', cell(700, 10, 40, 580), { left: 494, top: 270 }],
    ['over a cell that leaves no room anywhere', cell(10, 10, 780, 580), { left: 300, top: 8 }],
  ])('%s', (_, at, place) => {
    expect(placeBeside(at, CARD, ROOM)).toEqual(place);
  });
});
