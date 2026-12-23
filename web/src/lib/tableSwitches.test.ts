import { describe, expect, it } from 'vitest';
import { resolveView } from './tableSwitches';

const held = (t: string | null, tables: boolean) => ({ view: { t, tables } });

describe('resolveView', () => {
  it('honours an old ?t= or ?tables=1 link once and marks it for cleaning', () => {
    expect(resolveView('?t=25-50-200bb', 'navigate', null)).toEqual({ view: { t: '25-50-200bb', tables: false }, legacy: true });
    expect(resolveView('?tables=1', 'navigate', held('1-2-200bb', true))).toEqual({ view: { t: null, tables: true }, legacy: true });
    expect(resolveView('?tables=1&t=x', 'reload', null)).toEqual({ view: { t: 'x', tables: true }, legacy: true });
    expect(resolveView('?tables=0', 'navigate', null)).toEqual({ view: { t: null, tables: false }, legacy: false });
  });

  it('starts a new visit on the landing whatever the tab remembers', () => {
    expect(resolveView('', 'navigate', held('1-2-200bb', true)).view).toEqual({ t: null, tables: false });
    expect(resolveView('', 'prerender', held('a', true)).view).toEqual({ t: null, tables: false });
  });

  it('keeps the view of the entry on a reload or a history step', () => {
    expect(resolveView('', 'reload', held('a', true)).view).toEqual({ t: 'a', tables: true });
    expect(resolveView('', 'back_forward', held(null, true)).view).toEqual({ t: null, tables: true });
  });

  it('falls back to the landing on a broken or foreign memory without throwing', () => {
    for (const bad of [null, 'x', { other: 1 }, { view: null }, { view: 'nope' }, { view: { t: 3, tables: true } }, { view: { t: 'a' } }]) {
      expect(resolveView('', 'reload', bad).view).toEqual({ t: null, tables: false });
    }
  });
});
