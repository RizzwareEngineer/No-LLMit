import { expect, it } from 'vitest';
import { actionLabel, carriesAmount } from './actions';

it('only a move that puts chips in carries an amount, and an all-in is written with a dash', () => {
  expect(['FOLD', 'CHECK', 'CALL', 'BET', 'RAISE', 'ALL_IN'].filter(a => carriesAmount(a, 50))).toEqual(['CALL', 'BET', 'RAISE', 'ALL_IN']);
  expect(carriesAmount('CALL', 0)).toBe(false);
  expect(['ALL_IN', 'RAISE'].map(actionLabel)).toEqual(['ALL-IN', 'RAISE']);
});
