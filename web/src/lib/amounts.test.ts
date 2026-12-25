import { describe, expect, it, vi } from 'vitest';
import { amountParts, inBB } from './amounts';
import { formatAmount } from './format';

describe('an amount on the table', () => {
  it('is whole chips grouped in chips, big blinds with one decimal under 100 BB, and whole grouped big blinds from 100 BB up', () => {
    expect(formatAmount(1234, null)).toBe('1,234');
    expect(formatAmount(1234.6, null)).toBe('1,235');
    expect(formatAmount(0, null)).toBe('0');
    expect(formatAmount(55, 10)).toBe('5.5 BB');
    expect(formatAmount(999, 10)).toBe('99.9 BB');
    expect(formatAmount(10, 10)).toBe('1 BB');
    expect(formatAmount(-55, 10)).toBe('-5.5 BB');
    expect(formatAmount(1000, 10)).toBe('100 BB');
    expect(formatAmount(1234, 10)).toBe('123 BB');
    expect(formatAmount(123456, 10)).toBe('12,346 BB');
    expect(formatAmount(-1000, 10)).toBe('-100 BB');
    expect(formatAmount(55, 10, false)).toBe('5.5');
    expect(formatAmount(55, null, false)).toBe('55');
  });

  it('hands NumberFlow the value, its decimals and its suffix', () => {
    expect(amountParts(55, 10)).toEqual({ value: 5.5, format: { maximumFractionDigits: 1 }, suffix: ' BB' });
    expect(amountParts(1000, 10)).toEqual({ value: 100, format: { maximumFractionDigits: 0 }, suffix: ' BB' });
    expect(amountParts(-995, 10)).toEqual({ value: -99.5, format: { maximumFractionDigits: 1 }, suffix: ' BB' });
    expect(amountParts(55, null)).toEqual({ value: 55, format: { maximumFractionDigits: 0 }, suffix: '' });
  });
});

it('the Chips/BB switch keeps its choice under the key and words that returning visitors have saved', () => {
  const store: Record<string, string> = { 'nollmit:amounts': 'bb' };
  vi.stubGlobal('localStorage', { getItem: (k: string) => store[k] ?? null, setItem: (k: string, v: string) => { store[k] = v; } });
  expect(inBB.get()).toBe(true);
  inBB.set(false);
  expect(store).toEqual({ 'nollmit:amounts': 'chips' });
  vi.unstubAllGlobals();
});
