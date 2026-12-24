import { assert, test } from 'vitest';
import { TILES } from '@/components/paging/screenOrder';
import { barPlace, barStatus } from './barStatus';

test('the bar counts only the tables the engine runs, with one table in the singular', () => {
  const off = { off: true };
  assert.strictEqual(barStatus('Live', [off, {}, off, off], 12).text, 'Live · 1 table · 12 watching');
  assert.strictEqual(barStatus('Live', [{}, {}], undefined).text, 'Live · 2 tables');
  assert.strictEqual(barStatus('Paused', [{}], undefined).text, 'Paused');
});

test('the bar marks Stats on Stats and on every tile of it, and the table or About on theirs', () => {
  assert.deepEqual(['stats', ...Object.keys(TILES)].map(barPlace), ['stats', 'stats', 'stats', 'stats']);
  assert.deepEqual(['table', 'about'].map(barPlace), ['table', 'about']);
});
