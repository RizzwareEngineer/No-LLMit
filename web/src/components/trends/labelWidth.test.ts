import { expect, it } from 'vitest';
import { digitsAs } from './labelWidth';

it('digitsAs takes every digit for the widest one, so that a label keeps its width', () => {
  expect(digitsAs('+1,234.5')).toBe('+8,888.8');
  expect(digitsAs('')).toBe('');
});
