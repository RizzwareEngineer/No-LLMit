import { expect, it } from 'vitest';
import { fadeWidth } from './useRightFade';

const table = { from: 0, width: 300, whole: 600, edge: 300, columns: [{ left: 0, right: 280 }, { left: 280, right: 340 }, { left: 340, right: 600 }] };

it('fades the part of the column that the right edge cuts, between 8 and 32 pixels, and nothing at the end of the scroll', () => {
  expect(fadeWidth(table)).toBe(20);
  expect(fadeWidth({ ...table, edge: 283 })).toBe(8);
  expect(fadeWidth({ ...table, edge: 335 })).toBe(32);
  expect(fadeWidth({ ...table, columns: [] })).toBe(32);
  expect(fadeWidth({ ...table, from: 299 })).toBe(0);
  expect(fadeWidth({ ...table, from: 298 })).toBe(20);
});
