import { describe, expect, it } from 'vitest';
import { CAP_BB, MAX_COLS, PER_COL, PILE, chipStacks, chipsFor, meterFor } from './chips';

describe("a bet's pile of chips", () => {
  it('is nothing for no amount', () => {
    expect(chipStacks(0)).toEqual([]);
    expect(chipStacks(-50)).toEqual([]);
  });

  it('is one chip from 1 to 9', () => {
    expect(chipStacks(1)).toEqual([1]);
    expect(chipStacks(9)).toEqual([1]);
    expect(chipStacks(9.9)).toEqual([1]);
  });

  it('is one stack of 2 to 4 from 10 to 99, a chip more every 35', () => {
    expect([10, 34, 35, 69, 70, 99].map(chipStacks)).toEqual([[2], [2], [3], [3], [4], [4]]);
  });

  it('is two stacks from 100, three from 300, four from 1,000 and five from 3,000, heaped as the pile', () => {
    expect(chipStacks(100)).toEqual([5, 4]);
    expect(chipStacks(299)).toEqual([5, 4]);
    expect(chipStacks(300)).toEqual([5, 4, 5]);
    expect(chipStacks(999)).toEqual([5, 4, 5]);
    expect(chipStacks(1000)).toEqual([5, 4, 5, 3]);
    expect(chipStacks(2999)).toEqual([5, 4, 5, 3]);
    expect(chipStacks(3000)).toEqual([5, 4, 5, 3, 4]);
    expect(chipStacks(1_000_000)).toEqual([...PILE]);
  });
});

describe("a far seat's stack glyph", () => {
  it('draws 0.632 chips per square root of the big blinds: 1,000 bb is 20, 300 is 11, 100 is 6, 20 is 3, 1 is 1', () => {
    expect([1000, 300, 100, 20, 1].map(chipsFor)).toEqual([20, 11, 6, 3, 1]);
  });

  it('draws at least one chip for any stack, none for none, and never more than 20', () => {
    expect(chipsFor(0.1)).toBe(1);
    expect(chipsFor(0)).toBe(0);
    expect(chipsFor(-3)).toBe(0);
    expect(chipsFor(5000)).toBe(20);
  });

  it('adds chips as the stack grows, never fewer', () => {
    let was = 0;
    for (let bb = 0; bb <= 2000; bb += 0.5) { const n = chipsFor(bb); expect(n, `${bb} bb`).toBeGreaterThanOrEqual(was); was = n; }
  });

  it('fills the meter on the same square-root scale, full at 1,000 bb', () => {
    expect(meterFor(1000)).toBe(1);
    expect(meterFor(250)).toBe(0.5);
    expect(meterFor(4000)).toBe(1);
    expect(meterFor(0)).toBe(0);
    expect(meterFor(-1)).toBe(0);
  });

  it('holds 20 chips in three columns of seven, capped at 1,000 bb', () => {
    expect([PER_COL, MAX_COLS, CAP_BB]).toEqual([7, 3, 1000]);
    expect(PER_COL * MAX_COLS).toBeGreaterThanOrEqual(chipsFor(CAP_BB));
  });
});
