// ?stacks=1's chip breakdown (chips.ts), under plain Node.
// Run from web/: node --experimental-strip-types --test src/lib/chips.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ARMS, CAP, CHIPS, DENOMS, INLAY, MAX_DRAWN, chipColumns, drawnValue } from './chips.ts';

const STAKES = [[1, 2], [5, 10], [25, 50], [100, 200]];
// The owner's table (round 13): the Lodge's new-set chips as sampled from its photos, $1 and $5 from the catalogue,
// $25,000 from the owner's memory.
const TABLE = {
  25000: ['#f08a24', '#b85a0c', 'owner'],
  5000: ['#f79ec0', '#f9516a', 'photo'],
  1000: ['#e2c673', '#f2b055', 'photo'],
  500: ['#6e3681', '#2e2753', 'photo'],
  100: ['#162127', '#345d6d', 'photo'],
  25: ['#16b378', '#6db392', 'photo'],
  5: ['#d02a2a', '#6e1016', 'catalogue'],
  1: ['#2463c9', '#0f2f6e', 'catalogue'],
};

test('the Lodge chips, one table: the owner\'s colours and sources, $25,000 the highest, no $250,000', () => {
  assert.deepEqual(DENOMS.map(d => d.value), [25000, 5000, 1000, 500, 100, 25, 5, 1]);
  assert.equal(DENOMS, CHIPS, 'one table');
  assert.equal(INLAY, '#161f25', 'the black inlay');
  assert.equal(ARMS, 6, 'six arms in the swirl');
  for (const d of DENOMS) {
    const [base, pattern, src] = TABLE[d.value];
    assert.equal(d.base, base, `$${d.value} base`);
    assert.equal(d.pattern, pattern, `$${d.value} pattern`);
    assert.deepEqual(d.source, { base: src, pattern: src }, `$${d.value} source`);
    assert.equal(d.diameter, d.value >= 1000 ? 43 : 39, `$${d.value}: ${d.diameter}mm (large $1,000 to $25,000)`);
  }
  assert.ok(!DENOMS.some(d => d.value === 250000), 'no $250,000 chip');
  for (let i = 1; i < DENOMS.length; i++) assert.equal(DENOMS[i - 1].value % DENOMS[i].value, 0, 'each divides the next up: greedy is the fewest chips');
});

test('the cap: CAP $25,000s plus the most the lower chips leave ($24,999)', () => {
  assert.equal(CAP, 10);
  assert.equal(MAX_DRAWN, 274999);
  const show = a => chipColumns(a).cols.map(c => `${c.n}x${c.denom.value}`).join(' ');
  assert.equal(show(24999), '4x5000 4x1000 1x500 4x100 3x25 4x5 4x1');
  assert.equal(show(274999), '10x25000 4x5000 4x1000 1x500 4x100 3x25 4x5 4x1');
  assert.equal(chipColumns(274999).capped, false);
  assert.equal(chipColumns(275000).capped, true);
});

test('worked examples', () => {
  const show = a => chipColumns(a).cols.map(c => `${c.n}x${c.denom.value}`).join(' ');
  assert.equal(show(187), '1x100 3x25 2x5 2x1');
  assert.equal(show(2000), '2x1000');
  assert.equal(show(13456), '2x5000 3x1000 4x100 2x25 1x5 1x1');
  assert.equal(show(54999), '2x25000 4x1000 1x500 4x100 3x25 4x5 4x1');
  assert.equal(show(6631), '1x5000 1x1000 1x500 1x100 1x25 1x5 1x1');
  assert.equal(show(900), '1x500 4x100');
  // A 1000 bb stack at 100/200: eight $25,000s, not capped.
  assert.equal(show(200000), '8x25000');
  assert.equal(chipColumns(200000).capped, false);
  assert.equal(show(400000), show(MAX_DRAWN));
  assert.equal(chipColumns(400000).capped, true);
  assert.deepEqual(chipColumns(0).cols, []);
});

test('fewest chips: no column could be swapped for fewer higher chips, highest first, none over the cap', () => {
  for (let a = 0; a <= 300000; a += a < 3000 ? 1 : a < 60000 ? 7 : 97) {
    const { cols } = chipColumns(a);
    assert.equal(drawnValue(cols), Math.min(a, MAX_DRAWN));
    for (let i = 1; i < cols.length; i++) assert.ok(cols[i - 1].denom.value > cols[i].denom.value);
    for (const c of cols) {
      assert.ok(c.n >= 1 && c.n <= CAP, `${a}: a column of ${c.n}`);
      const up = DENOMS[DENOMS.indexOf(c.denom) - 1];
      if (up) assert.ok(c.n * c.denom.value < up.value, `${a}: ${c.n} x ${c.denom.value} makes a ${up.value}`);
    }
  }
});

test('monotonic by value at 1/2, 5/10, 25/50 and 100/200, stacks 10 bb to 1000 bb: a bigger stack never draws less, none capped', () => {
  for (const [, bb] of STAKES) {
    let prev = -1;
    for (let a = 10 * bb; a <= 1000 * bb; a += 1) {
      const { cols, capped } = chipColumns(a), v = drawnValue(cols);
      assert.ok(v >= prev, `${bb}: $${a} draws $${v}, less than $${a - 1}'s $${prev}`);
      assert.ok(!capped, `${bb}: $${a} capped (the cap is $${MAX_DRAWN})`);
      prev = v;
    }
  }
  let prev = -1, prevCapped = false;
  for (let a = 0; a <= 600000; a += 13) {
    const { cols, capped } = chipColumns(a), v = drawnValue(cols);
    assert.ok(v >= prev && (capped || !prevCapped), `$${a}`);
    prev = v; prevCapped = capped;
  }
});
