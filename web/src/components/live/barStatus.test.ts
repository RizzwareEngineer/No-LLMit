import { assert, test } from 'vitest';
import { barStatus } from './barStatus';

test('the bar counts only the tables the engine runs, with one table in the singular', () => {
  const off = { off: true };
  assert.strictEqual(barStatus('Live', [off, {}, off, off], 12).text, 'Live · 1 table · 12 watching');
  assert.strictEqual(barStatus('Live', [{}, {}], undefined).text, 'Live · 2 tables');
  assert.strictEqual(barStatus('Paused', [{}], undefined).text, 'Paused');
});
