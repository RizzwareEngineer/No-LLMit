import { expect, it } from 'vitest';
import { sideShift } from './why';

it('the block beside the table moves towards the middle of the free space and the window, and stays inside its column', () => {
  expect(sideShift(1000, 1400, 1440, 400)).toBe(0);
  expect(sideShift(1000, 1400, 1440, 200)).toBe(20);
  expect(sideShift(1000, 1400, 1900, 200)).toBe(100);
  expect(sideShift(1000, 1400, 900, 200)).toBe(-100);
});
