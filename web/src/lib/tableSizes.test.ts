import { describe, expect, it } from 'vitest';
import { STAGE } from './stageFit';
import { SPACE } from './spacing';
import { TABLE_W, SEAT } from './tableSizes';

describe('the table', () => {
  it('never makes the table smaller: seats stay 200 by 128 and the table 1000 px wide', () => {
    expect(SEAT).toEqual({ w: 200, h: 128 });
    expect(TABLE_W).toBe(1000);
    expect(STAGE.w).toBeLessThanOrEqual(TABLE_W + SPACE.s6 + 240);
  });
});
