import { assert, test } from 'vitest';
import { rankScale } from './statsView';

const model = (bb100: number, ci: [number, number] | null) => ({ bb100, bb100_ci: ci });

test('the ranking scale holds zero, every dot and every normal range, and caps an absurd range at 4x the largest |bb/100|', () => {
  const a = model(10, [-5, 25]), b = model(-20, [-60, 20]);
  assert.deepEqual(rankScale([a, b]), [-64.25, 29.25]);
  assert.deepEqual(rankScale([a, b, model(30, [-900, 960])]), [-132, 132]);
  assert.deepEqual(rankScale([model(5, null)]), [-0.25, 5.25]);
  assert.deepEqual(rankScale([]), [-1.1, 1.1]);
});
