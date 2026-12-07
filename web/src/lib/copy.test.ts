import { readFileSync } from 'node:fs';
import { assert, test } from 'vitest';
import { STEPS } from './aboutSteps';
import { DONATION, OWNER_HANDLE, TAGLINE, WHY } from './copy';

test('the donation text is the owner\'s three sentences word for word, and every line of the tagline, the why, the donation text and the walkthrough steps is one sentence', () => {
  assert.deepEqual(DONATION, [
    '@RizzwareEngineer pays for every inference call out of pocket.',
    "Today's budget runs one table of frontier open-weight models, 9 AM to 9 PM ET.",
    'Every donation opens more tables, seats stronger models, and ultimately gives the open-source community better data to push both LLMs and poker forward.',
  ]);
  const lines = [TAGLINE, ...WHY, ...DONATION, ...STEPS.map(s => s.title)];
  for (const line of lines) assert.equal(line.match(/[.!?](\s|$)/g)?.length, 1, line);
});

test('the README says the same donation text, the handle linked, before its Donate link', () => {
  const readme = readFileSync(new URL('../../../README.md', import.meta.url), 'utf8');
  const section = readme.split('## Donations\n')[1].split('\n## ')[0].trim().split('\n');
  const plain = section.map(l => l.replace(`[${OWNER_HANDLE}](https://github.com/RizzwareEngineer)`, OWNER_HANDLE));
  assert.deepEqual(plain, [...DONATION, '[Donate](https://github.com/sponsors/RizzwareEngineer)']);
});
