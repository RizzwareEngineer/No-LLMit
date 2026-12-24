import { expect, test } from 'vitest';
import { sameFields, sameList } from './kept';

test('two values are the same when every field is, and a field more, less or changed makes them differ', () => {
  expect(sameFields({ left: 1, top: 2 }, { top: 2, left: 1 })).toBe(true);
  expect(sameFields({ left: 1, top: 2 }, { left: 1, top: 3 })).toBe(false);
  expect(sameFields<{ key: string; off?: boolean }>({ key: 'a' }, { key: 'a', off: true })).toBe(false);
  expect(sameFields<{ key: string; off?: boolean }>({ key: 'a', off: true }, { key: 'a' })).toBe(false);
});

test('two lists are the same when they hold the same values in the same order', () => {
  expect(sameList([], [])).toBe(true);
  expect(sameList([{ key: 'a' }, { key: 'b' }], [{ key: 'a' }, { key: 'b' }])).toBe(true);
  expect(sameList([{ key: 'a' }, { key: 'b' }], [{ key: 'b' }, { key: 'a' }])).toBe(false);
  expect(sameList([{ key: 'a' }], [{ key: 'a' }, { key: 'b' }])).toBe(false);
});
