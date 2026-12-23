import { describe, expect, it } from 'vitest';
import { TABLE_VIEW, viewAfter } from './view';

describe('what a visitor chose in the Profiles card', () => {
  it('sorts by the column clicked, and the other way on the second click', () => {
    const once = viewAfter(TABLE_VIEW, { type: 'sort', key: 'vpip' });
    expect(once.sort).toEqual({ key: 'vpip', desc: true });
    expect(viewAfter(once, { type: 'sort', key: 'vpip' }).sort).toEqual({ key: 'vpip', desc: false });
  });

  it('shows every model, and only the seated ones again', () => {
    const all = viewAfter(TABLE_VIEW, { type: 'everyone' });
    expect([all.everyone, viewAfter(all, { type: 'everyone' }).everyone]).toEqual([true, false]);
  });

  it('picks rows one by one, lets one go on the second click, lets all go at once, and keeps the sort', () => {
    const sorted = viewAfter(TABLE_VIEW, { type: 'sort', key: 'af' });
    const two = ['a', 'b'].reduce((v, name) => viewAfter(v, { type: 'pick', name }), sorted);
    expect([...two.picked]).toEqual(['a', 'b']);
    expect([...viewAfter(two, { type: 'pick', name: 'a' }).picked]).toEqual(['b']);
    expect(viewAfter(two, { type: 'unpick' })).toEqual(sorted);
    expect(TABLE_VIEW.picked.size).toBe(0);
  });
});
