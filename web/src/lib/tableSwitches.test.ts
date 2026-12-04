import { describe, expect, it } from 'vitest';
import { resolveView } from './tableSwitches';

const stored = (t: string | null, tables: boolean) => JSON.stringify({ t, tables });

describe('resolveView', () => {
  it('honours an old ?t= or ?tables=1 link once and marks it for cleaning', () => {
    expect(resolveView('?t=25-50-200bb', 'navigate', null, null)).toEqual({ view: { t: '25-50-200bb', tables: false }, legacy: true });
    expect(resolveView('?tables=1', 'navigate', null, stored('1-2-200bb', true))).toEqual({ view: { t: null, tables: true }, legacy: true });
    expect(resolveView('?tables=1&t=x', 'reload', null, null)).toEqual({ view: { t: 'x', tables: true }, legacy: true });
    expect(resolveView('?tables=0', 'navigate', null, null)).toEqual({ view: { t: null, tables: false }, legacy: false });
  });

  it('starts a new visit on the landing whatever the tab remembers', () => {
    expect(resolveView('', 'navigate', null, stored('1-2-200bb', true)).view).toEqual({ t: null, tables: false });
    expect(resolveView('', 'prerender', { view: { t: 'a', tables: true } }, null).view).toEqual({ t: null, tables: false });
  });

  it('keeps the view on a reload or a history step, from the entry first and the tab second', () => {
    expect(resolveView('', 'reload', { view: { t: 'a', tables: true } }, stored('b', false)).view).toEqual({ t: 'a', tables: true });
    expect(resolveView('', 'back_forward', { view: { t: null, tables: true } }, null).view).toEqual({ t: null, tables: true });
    expect(resolveView('', 'reload', null, stored('b', false)).view).toEqual({ t: 'b', tables: false });
    expect(resolveView('', 'reload', { other: 1 }, stored(null, true)).view).toEqual({ t: null, tables: true });
  });

  it('falls back to the landing on a broken or foreign memory without throwing', () => {
    for (const bad of ['{', 'null', '"x"', JSON.stringify({ t: 3, tables: true }), JSON.stringify({ t: 'a' })]) {
      expect(resolveView('', 'reload', { view: 'nope' }, bad).view).toEqual({ t: null, tables: false });
    }
  });
});
