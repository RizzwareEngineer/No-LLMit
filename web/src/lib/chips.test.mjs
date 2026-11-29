// ?stacks=1's chip breakdown (chips.ts), under plain Node.
// Run from web/: node --experimental-strip-types --test src/lib/chips.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CAP, CHIPS, DENOMS, MAX_DRAWN, chipColumns, drawnValue } from './chips.ts';

const STAKES = [[1, 2], [5, 10], [25, 50], [100, 200]];

test('the Lodge chips, one table: $1 blue, $5 red, $25 green, $100 black, $500 purple, $1,000 yellow, $5,000 pink', () => {
  assert.deepEqual(DENOMS.map(d => d.value), [5000, 1000, 500, 100, 25, 5, 1]);
  assert.equal(DENOMS, CHIPS, 'one table');
  const SRC = ['photo', 'catalogue', 'inferred'];
  for (const d of DENOMS) {
    for (const k of ['base', 'insert', 'inlay']) {
      assert.match(d[k], /^#[0-9a-f]{6}$/, `$${d.value} ${k}`);
      assert.ok(SRC.includes(d.source[k]), `$${d.value} ${k}: its source`);
    }
    assert.equal(d.inserts, 4, `$${d.value}: 4 edge inserts`);
    assert.equal(d.diameter, d.value >= 1000 ? 43 : 39, `$${d.value}: ${d.diameter}mm`);
  }
  for (let i = 1; i < DENOMS.length; i++) assert.equal(DENOMS[i - 1].value % DENOMS[i].value, 0, 'each divides the next up: greedy is the fewest chips');
});

test('worked examples', () => {
  const show = a => chipColumns(a).cols.map(c => `${c.n}x${c.denom.value}`).join(' ');
  assert.equal(show(187), '1x100 3x25 2x5 2x1');
  assert.equal(show(2000), '2x1000');
  assert.equal(show(13456), '2x5000 3x1000 4x100 2x25 1x5 1x1');
  assert.equal(show(54999), '10x5000 4x1000 1x500 4x100 3x25 4x5 4x1');
  assert.equal(show(6631), '1x5000 1x1000 1x500 1x100 1x25 1x5 1x1');
  assert.equal(show(900), '1x500 4x100');
  assert.equal(chipColumns(54999).capped, false);
  assert.equal(show(200000), show(MAX_DRAWN));
  assert.equal(chipColumns(200000).capped, true);
  assert.deepEqual(chipColumns(0).cols, []);
});

test('fewest chips: no column could be swapped for fewer higher chips, highest first, none over the cap', () => {
  for (let a = 0; a <= 60000; a += a < 3000 ? 1 : 7) {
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

test('monotonic by value at 1/2, 5/10, 25/50 and 100/200, stacks 10 bb to 1000 bb: a bigger stack never draws less', () => {
  for (const [, bb] of STAKES) {
    let prev = -1, prevCapped = false;
    for (let a = 10 * bb; a <= 1000 * bb; a += 1) {
      const { cols, capped } = chipColumns(a), v = drawnValue(cols);
      assert.ok(v >= prev, `${bb}: $${a} draws $${v}, less than $${a - 1}'s $${prev}`);
      assert.ok(capped || !prevCapped, `${bb}: $${a} uncapped after a capped one`);
      prev = v; prevCapped = capped;
    }
  }
});
