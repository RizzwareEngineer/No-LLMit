import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const load = async () => {
  vi.resetModules();
  return import('./amounts');
};

describe('an amount on the table', () => {
  it('is whole chips, grouped, in chips', async () => {
    const { formatAmount } = await load();
    expect(formatAmount(1234, null)).toBe('1,234');
    expect(formatAmount(1234.6, null)).toBe('1,235');
    expect(formatAmount(0, null)).toBe('0');
  });

  it('is big blinds with one decimal under 100 BB', async () => {
    const { formatAmount } = await load();
    expect(formatAmount(55, 10)).toBe('5.5 BB');
    expect(formatAmount(999, 10)).toBe('99.9 BB');
    expect(formatAmount(10, 10)).toBe('1 BB');
    expect(formatAmount(-55, 10)).toBe('-5.5 BB');
  });

  it('is whole big blinds from 100 BB up, grouped', async () => {
    const { formatAmount } = await load();
    expect(formatAmount(1000, 10)).toBe('100 BB');
    expect(formatAmount(1234, 10)).toBe('123 BB');
    expect(formatAmount(123456, 10)).toBe('12,346 BB');
    expect(formatAmount(-1000, 10)).toBe('-100 BB');
  });

  it('drops the unit when asked', async () => {
    const { formatAmount } = await load();
    expect(formatAmount(55, 10, false)).toBe('5.5');
    expect(formatAmount(55, null, false)).toBe('55');
  });

  it('hands NumberFlow the value, its decimals and its suffix', async () => {
    const { amountParts } = await load();
    expect(amountParts(55, 10)).toEqual({ value: 5.5, format: { maximumFractionDigits: 1 }, suffix: ' BB' });
    expect(amountParts(1000, 10)).toEqual({ value: 100, format: { maximumFractionDigits: 0 }, suffix: ' BB' });
    expect(amountParts(-995, 10)).toEqual({ value: -99.5, format: { maximumFractionDigits: 1 }, suffix: ' BB' });
    expect(amountParts(55, null)).toEqual({ value: 55, format: { maximumFractionDigits: 0 }, suffix: '' });
  });
});

describe('the Chips/BB switch', () => {
  let store: Record<string, string>;
  beforeEach(() => {
    store = {};
    vi.stubGlobal('localStorage', { getItem: (k: string) => store[k] ?? null, setItem: (k: string, v: string) => { store[k] = v; } });
  });
  afterEach(() => vi.unstubAllGlobals());

  it('starts in chips, and in big blinds when the stored choice says bb', async () => {
    expect((await load()).isBB()).toBe(false);
    store['nollmit:amounts'] = 'bb';
    expect((await load()).isBB()).toBe(true);
  });

  it('reads the stored choice once', async () => {
    const { isBB } = await load();
    expect(isBB()).toBe(false);
    store['nollmit:amounts'] = 'bb';
    expect(isBB()).toBe(false);
  });

  it('starts in chips where storage throws', async () => {
    vi.stubGlobal('localStorage', { getItem: () => { throw new Error('blocked'); }, setItem: () => { throw new Error('blocked'); } });
    const { isBB, setBB } = await load();
    expect(isBB()).toBe(false);
    setBB(true);
    expect(isBB()).toBe(true);
  });

  it('stores the choice and tells every listener, until it unsubscribes', async () => {
    const { isBB, setBB, subscribeAmounts } = await load();
    const heard = vi.fn();
    const off = subscribeAmounts(heard);
    setBB(true);
    expect([isBB(), store['nollmit:amounts'], heard.mock.calls.length]).toEqual([true, 'bb', 1]);
    setBB(false);
    expect([isBB(), store['nollmit:amounts'], heard.mock.calls.length]).toEqual([false, 'chips', 2]);
    off();
    setBB(true);
    expect(heard.mock.calls.length).toBe(2);
  });

  it("tells the listeners of a new big blind only, never of the same one or of none", async () => {
    const { setBigBlind, subscribeAmounts } = await load();
    const heard = vi.fn();
    subscribeAmounts(heard);
    setBigBlind(10);
    setBigBlind(0);
    setBigBlind(-2);
    expect(heard).not.toHaveBeenCalled();
    setBigBlind(20);
    setBigBlind(20);
    expect(heard).toHaveBeenCalledTimes(1);
  });
});
