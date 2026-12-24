import { assert, test } from 'vitest';
import { positionOf } from './positions';

test('a position the site does not know keeps its own name and gets the grey badge', () => {
  assert.deepEqual(positionOf('LJ'), { id: 'LJ', name: 'LJ', word: 'lj', tone: 'bg-gray-600 text-white' });
  assert.strictEqual(positionOf('CO').name, 'Cutoff');
});
