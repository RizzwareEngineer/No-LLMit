import { readFileSync } from 'node:fs';
import { assert, test } from 'vitest';
import { STEPS } from './aboutSteps';
import { DONATION, TAGLINE, WHY } from './copy';

test('every line of the tagline, the why, the donation text and the walkthrough steps is one sentence, and the donation text never says we', () => {
  const lines = [TAGLINE, ...WHY, DONATION, ...STEPS.map(s => s.title)];
  for (const line of lines) assert.equal(line.match(/[.!?](\s|$)/g)?.length, 1, line);
  assert.notMatch(DONATION, /\bwe\b/i);
});

test('the README says the same donation text before its Donate link', () => {
  const readme = readFileSync(new URL('../../../README.md', import.meta.url), 'utf8');
  const section = readme.split('## Donations\n')[1].split('\n## ')[0].trim().split('\n');
  assert.deepEqual(section, [DONATION, '[Donate](https://github.com/sponsors/RizzwareEngineer)']);
});
