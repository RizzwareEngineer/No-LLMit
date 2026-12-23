import { expect, it } from 'vitest';
import { type Held, heldAfter } from './hold';

const through = (steps: [live: string, on: boolean][], first: Held<string> = { shown: 'a', on: true, wake: 0 }) =>
  steps.reduce((held, [live, on]) => heldAfter(held, live, on), first);

it('follows the live data in sight, and holds the last of it out of sight', () => {
  expect(through([['b', true]])).toEqual({ shown: 'b', on: true, wake: 0 });
  expect(through([['b', true], ['b', false], ['c', false]])).toEqual({ shown: 'b', on: false, wake: 0 });
});

it('wakes once when it comes back in sight with new data, and not with the same', () => {
  expect(through([['a', false], ['a', true]])).toEqual({ shown: 'a', on: true, wake: 0 });
  expect(through([['a', false], ['b', false], ['b', true], ['c', true]])).toEqual({ shown: 'c', on: true, wake: 1 });
  expect(through([['b', true]], { shown: 'a', on: false, wake: 0 })).toEqual({ shown: 'b', on: true, wake: 1 });
});

it('stays the same object where nothing changed, in and out of sight', () => {
  const seen = { shown: 'a', on: true, wake: 0 }, hidden = { shown: 'a', on: false, wake: 0 };
  expect(heldAfter(seen, 'a', true)).toBe(seen);
  expect(heldAfter(hidden, 'b', false)).toBe(hidden);
});
