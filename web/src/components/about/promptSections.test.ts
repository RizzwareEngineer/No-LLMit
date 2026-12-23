import { assert, test } from 'vitest';
import { EXAMPLE_USER_PROMPT } from '@/lib/systemPrompt';
import { promptSections, sectionOf } from './promptSections';

test('the user prompt splits into the real prompt\'s sections, in order, text unchanged', () => {
  const s = promptSections(EXAMPLE_USER_PROMPT);
  assert.deepEqual(s.map(x => x.id), ['blinds', 'stacks', 'you', 'action', 'legal']);
  assert.strictEqual(s.map(x => x.text).join('\n\n'), EXAMPLE_USER_PROMPT);
  assert.match(s[2].text, /holding As Qd/);
  assert.match(s[3].text, /^Preflop:/);
  assert.strictEqual(sectionOf('Something else'), 'other');
});
