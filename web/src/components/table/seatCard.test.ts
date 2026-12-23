import { expect, it } from 'vitest';
import { cornerInView } from '@/components/SeatStats';
import { middleOf } from './useSeatCard';

it('the card of a seat stands in the middle of the table, and stays whole on the screen', () => {
  const card = { width: 300, height: 200 }, phone = { width: 393, height: 852 };
  expect(middleOf({ left: 16, top: 60, width: 361, height: 500 })).toEqual({ x: 196.5, y: 310 });
  expect(cornerInView({ x: 196.5, y: 310 }, card, phone)).toEqual({ left: 46.5, top: 210 });
  expect(cornerInView({ x: 0, y: -400 }, card, phone)).toEqual({ left: 8, top: 8 });
  expect(cornerInView({ x: 400, y: 900 }, card, phone)).toEqual({ left: 85, top: 644 });
  expect(cornerInView({ x: 100, y: 100 }, card, { width: 200, height: 150 }), 'a screen smaller than the card').toEqual({ left: 8, top: 8 });
});
