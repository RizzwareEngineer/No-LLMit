import { describe, expect, it } from 'vitest';
import { grouped, signed, signedBrief, signedCompact, roundAway } from './format';

describe("the site's one number format", () => {
  it('picks signedBrief\'s decimals from the rounded figure: 99.96 is +100, never +100.0', () => {
    expect(signedBrief(99.94)).toBe('+99.9');
    expect(signedBrief(99.96)).toBe('+100');
    expect(signedBrief(-99.97)).toBe('−100');
    expect(signedBrief(100.04)).toBe('+100');
    expect(signedBrief(1306.2)).toBe('+1,306');
    expect(signedBrief(99.95)).toBe('+100');
    expect(signedBrief(-99.95)).toBe('−100');
  });

  it('groups thousands with commas, signs with a plus, a true minus or nothing at zero, and shortens to thousands in lower case', () => {
    expect(grouped(1234567)).toBe('1,234,567');
    expect(grouped(-1234.56)).toBe('1,235');
    expect(grouped(1234.5, 2)).toBe('1,234.50');
    expect(grouped(0)).toBe('0');
    expect(signed(12.34)).toBe('+12.3');
    expect(signed(-12.34)).toBe('−12.3');
    expect(signed(0)).toBe('0.0');
    expect(signed(-0.04)).toBe('−0.0');
    expect(signed(1234.5, 0)).toBe('+1,235');
    expect(signedCompact(1234)).toBe('+1.2k');
    expect(signedCompact(-12345, 0)).toBe('−12k');
    expect(signedCompact(999)).toBe('+999');
    expect(signedCompact(0)).toBe('0');
    expect(signedCompact(2_500_000)).toBe('+2.5m');
  });

  it('takes a whole number with halves away from zero, as the engine does, and leaves no minus zero', () => {
    expect([587.5, -587.5, -587.4].map(roundAway)).toEqual([588, -588, -587]);
    expect(signed(roundAway(-0.3), 0)).toBe('0');
  });
});
