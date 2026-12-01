import { assert, test } from 'vitest';
import { TAGLINE, WHY } from './copy';

const sentences = (s: string) => s.split(/(?<=[.!?])\s+/).filter(Boolean);

test('the tagline is one sentence', () => {
  assert.equal(TAGLINE, 'A live poker arena for LLMs.');
  assert.equal(sentences(TAGLINE).length, 1);
});

test('the why is two lines of one sentence each', () => {
  assert.equal(WHY.length, 2);
  for (const line of WHY) assert.equal(sentences(line).length, 1);
});
