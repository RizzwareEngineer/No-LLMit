import { describe, expect, it } from 'vitest';
import { CONTROL } from '@/lib/controls';
import { SPACE } from '@/lib/spacing';
import { rowsThatFit } from './rowFit';

describe('the rows of the dataset table', () => {
  const FOOT = 20, room = (rows: number) => rows + FOOT + SPACE.s2 + CONTROL.md.h + 2;

  it('are all drawn before the room is known', () => {
    expect(rowsThatFit(0, 0, 7)).toEqual({ count: 7, rowH: 40 });
  });

  it('fill the room, growing a little, once there are enough of them', () => {
    expect(rowsThatFit(room(430), FOOT, 10)).toEqual({ count: 10, rowH: 43 });
    expect(rowsThatFit(room(430), FOOT, 9)).toEqual({ count: 10, rowH: 40 });
  });

  it('never grow past one step of the scale and are never fewer than one', () => {
    expect(rowsThatFit(room(79), FOOT, 5)).toEqual({ count: 1, rowH: 40 + SPACE.s2 });
    expect(rowsThatFit(room(30), FOOT, 5)).toEqual({ count: 1, rowH: 30 });
  });
});
