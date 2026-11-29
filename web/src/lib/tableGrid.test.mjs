// The overview's order and grid (owner round 11): stakes, then depth; one stake per row where that draws the tables no
// smaller; neighbours on the grid as drawn.
// Run from web/: node --experimental-strip-types --test src/lib/tableGrid.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { gridOf, neighbourKey, placeOf, sortKeys } from './tableGrid.ts';
import { SUPPORTED_TABLES } from './tableSet.ts';

const PRIORITY = SUPPORTED_TABLES.map(t => t.key);

test('the owner\'s example for ten tables: by stakes, then depth', () => {
  assert.deepEqual(sortKeys(PRIORITY.slice(0, 10)), ['1-2-100bb', '1-2-200bb', '1-2-500bb', '5-10-100bb', '5-10-200bb', '5-10-500bb',
    '25-50-100bb', '25-50-200bb', '100-200-100bb', '100-200-200bb']);
});

test('the rows read in that order, live and shell alike', () => {
  for (let n = 2; n <= 16; n++) for (const [w, h] of [[1360, 700], [1200, 560], [1648, 900]]) {
    const g = gridOf([...PRIORITY.slice(0, n)].reverse(), w, h);
    assert.deepEqual(g.rows.flat(), sortKeys(PRIORITY.slice(0, n)), `${n} at ${w}x${h}`);
  }
});

test('one stake per row only where the tables are drawn no smaller', () => {
  const sixteen = gridOf(PRIORITY, 1360, 760);
  if (sixteen.byStake) assert.ok(sixteen.rows.every(r => new Set(r.map(k => k.split('-')[1])).size === 1));
  const plain = gridOf(PRIORITY.slice(0, 10), 1360, 700), stake = gridOf(PRIORITY.slice(0, 10), 1360, 700);
  assert.equal(plain.tw, stake.tw);
  // A wide, short box: four tables a row draw larger than three a row over four rows, so the plain grid.
  const ten = gridOf(PRIORITY.slice(0, 10), 1360, 700);
  assert.equal(ten.byStake, false);
  assert.equal(ten.cols, 4);
});

test('neighbours on the grid as drawn: a short row centred', () => {
  const rows = [['a', 'b', 'c'], ['d', 'e']];
  assert.deepEqual(placeOf(rows, 'd'), [0.5, 1]);
  assert.equal(neighbourKey(rows, 'b', 'down'), 'd'); // 0.5 and 1.5 as near: the left one
  assert.equal(neighbourKey(rows, 'c', 'down'), 'e');
  assert.equal(neighbourKey(rows, 'd', 'up'), 'a');
  assert.equal(neighbourKey(rows, 'e', 'up'), 'b');
  assert.equal(neighbourKey(rows, 'd', 'right'), 'e');
  assert.equal(neighbourKey(rows, 'a', 'left'), null);
  assert.equal(neighbourKey(rows, 'e', 'down'), null);
});
