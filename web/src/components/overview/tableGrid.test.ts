import { describe, expect, it } from 'vitest';
import { neighbourKey, placeOf } from './tableGrid';

describe("a table's neighbours", () => {
  const rows = [['a', 'b', 'c'], ['d', 'e']];

  it('are left and right in its own row, and the nearest table across in the row above or below, a short row centred, the left one of two as near', () => {
    expect([neighbourKey(rows, 'b', 'left'), neighbourKey(rows, 'b', 'right')]).toEqual(['a', 'c']);
    expect(neighbourKey(rows, 'd', 'right')).toBe('e');
    expect(placeOf(rows, 'd')).toEqual([0.5, 1]);
    expect(neighbourKey(rows, 'b', 'down')).toBe('d');
    expect(neighbourKey(rows, 'c', 'down')).toBe('e');
    expect(neighbourKey(rows, 'd', 'up')).toBe('a');
    expect(neighbourKey(rows, 'e', 'up')).toBe('b');
  });

  it('are none past the ends of a row, past the top or the bottom row, and for a table not on the grid', () => {
    expect(neighbourKey(rows, 'a', 'left')).toBeNull();
    expect(neighbourKey(rows, 'c', 'right')).toBeNull();
    expect(neighbourKey(rows, 'a', 'up')).toBeNull();
    expect(neighbourKey(rows, 'e', 'down')).toBeNull();
    expect(neighbourKey(rows, 'zz', 'left')).toBeNull();
    expect(placeOf(rows, 'zz')).toBeNull();
  });
});
