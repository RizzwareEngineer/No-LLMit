import { describe, expect, it } from 'vitest';
import { figureEms, fitFigure, grouped, signed, signedBrief, signedCompact } from './format';

describe("the site's one number format", () => {
  it('picks signedBrief\'s decimals from the rounded figure: 99.96 is +100, never +100.0', () => {
    expect(signedBrief(99.94)).toBe('+99.9');
    expect(signedBrief(99.96)).toBe('+100');
    expect(signedBrief(-99.97)).toBe('−100');
    expect(signedBrief(100.04)).toBe('+100');
    expect(signedBrief(1306.2)).toBe('+1,306');
    expect(signedBrief(99.95)).toBe('+100');
    expect(signedBrief(-99.95)).toBe('\u2212100');
  });

  it('never has fitFigure draw a form wider than its cell when a narrower one fits', () => {
    expect(fitFigure(18500, 34, 14)).toBe('+19k');
    expect(fitFigure(-12345, 34, 14)).toBe('−12k');
    expect(fitFigure(999.6, 34, 14)).toBe('+1k');
    expect(fitFigure(1234.5, 200, 14)).toBe('+1,234.5');
    expect(fitFigure(485.9, 34, 14)).toBe('+486');
    expect(fitFigure(1450, 34, 14, 38.7)).toBe('+1.5k');
    expect(fitFigure(-2499, 34, 14, 38.7)).toBe('−2.5k');
    expect(fitFigure(18500, 34, 14, 38.7)).toBe('+19k');
    for (const room of [30, 34, 38.8, 47.5, 64]) for (const px of [13, 14]) for (let v = 0.05; v < 300000; v *= 1.013) for (const n of [v, -v]) {
      const forms = [signed(n), signed(n, 0), signedCompact(n), signedCompact(n, 0)], t = fitFigure(n, room, px);
      if (forms.some(f => figureEms(f) * px <= room)) expect(figureEms(t) * px <= room, `${n} in ${room}px at ${px}px drew ${t}`).toBe(true);
      else expect(figureEms(t), `${n}: not the narrowest form`).toBe(Math.min(...forms.map(figureEms)));
    }
  });

  it('groups thousands with commas, whole by default, and drops the sign', () => {
    expect(grouped(1234567)).toBe('1,234,567');
    expect(grouped(-1234.56)).toBe('1,235');
    expect(grouped(1234.5, 2)).toBe('1,234.50');
    expect(grouped(0)).toBe('0');
  });

  it('signs a figure with a plus, a true minus or nothing at zero, one decimal by default', () => {
    expect(signed(12.34)).toBe('+12.3');
    expect(signed(-12.34)).toBe('\u221212.3');
    expect(signed(0)).toBe('0.0');
    expect(signed(-0.04)).toBe('\u22120.0');
    expect(signed(1234.5, 0)).toBe('+1,235');
  });

  it('shortens a figure to thousands, signed, in lower case', () => {
    expect(signedCompact(1234)).toBe('+1.2k');
    expect(signedCompact(-12345, 0)).toBe('\u221212k');
    expect(signedCompact(999)).toBe('+999');
    expect(signedCompact(0)).toBe('0');
    expect(signedCompact(2_500_000)).toBe('+2.5m');
  });

  it('measures a figure in em: a digit or sign 0.62, a comma or point 0.29, a k 0.53', () => {
    expect(figureEms('8')).toBe(0.62);
    expect(figureEms(',')).toBe(0.29);
    expect(figureEms('.')).toBe(0.29);
    expect(figureEms('k')).toBe(0.53);
    expect(figureEms('+1,234.5')).toBeCloseTo(6 * 0.62 + 2 * 0.29);
    expect(figureEms('')).toBe(0);
  });

  it('keeps a whole figure in full where it fits, else its shortened form in the whole cell, else whole thousands', () => {
    expect(fitFigure(12.3, 100, 14)).toBe('+12.3');
    expect(fitFigure(1234.5, 60, 14)).toBe('+1,235');
    expect(fitFigure(1450, 30, 14, 38)).toBe('+1.5k');
    expect(fitFigure(1450, 30, 14, 37)).toBe('+1k');
    expect(fitFigure(1450, 30, 14)).toBe('+1k');
    expect(fitFigure(18500, 10, 14)).toBe('+19k');
    expect(fitFigure(12.3, figureEms('+12.3') * 14, 14), 'a figure exactly as wide as its room fits').toBe('+12.3');
  });

  it('is en-US for grouped and signed whatever the runtime locale', () => {
    expect(grouped(2366.3, 1)).toBe('2,366.3');
    expect(signed(-12345, 0)).toBe('−12,345');
  });
});
