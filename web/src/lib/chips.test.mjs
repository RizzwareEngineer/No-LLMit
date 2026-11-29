// Run from web/: node --experimental-strip-types --test src/lib/chips.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ARMS, CAP, CHIPS, DENOMS, FELT_ROOM, INLAY, MAX_DRAWN, SEAT_GLYPH, T, betRowWidth, chipColumns, columnsLayout, drawnValue, roomColumns, seatGlyphAt, splitTall, tallIn, topChip } from './chips.ts';
import { unitText, unitTexts } from './format.ts';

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

const DEPTHS = [100, 200, 500, 1000];

test('a seat glyph fits the room beside the stack number for every supported table, up to twice its depth', () => {
  for (const [, bb] of STAKES) for (const depth of DEPTHS) for (const k of [0.01, 0.37, 1, 1.5, 2]) {
    const stack = Math.round(depth * bb * k), g = roomColumns(stack, SEAT_GLYPH.room);
    assert.ok(g.h <= SEAT_GLYPH.room, `${stack}: ${g.h}px tall in ${SEAT_GLYPH.room}`);
    assert.ok(g.w <= SEAT_GLYPH.right - 40 - 48 - SEAT_GLYPH.gap, `${stack}: ${g.w}px wide`);
    assert.equal(drawnValue(g.cols), Math.min(stack, MAX_DRAWN), `${stack}: split columns keep the value`);
    assert.ok(seatGlyphAt(48, g).fits);
  }
});

test('felt bets and the pot fit their room', () => {
  for (const a of [1, 99, 2500, 24999, 200000, 274999]) assert.ok(roomColumns(a, FELT_ROOM).h <= FELT_ROOM, `${a}`);
  assert.equal(tallIn(SEAT_GLYPH.room), 6);
  assert.ok(columnsLayout([{ denom: DENOMS[0], n: tallIn(FELT_ROOM) }], tallIn(FELT_ROOM)).h <= FELT_ROOM);
  assert.ok(columnsLayout([{ denom: DENOMS[0], n: tallIn(FELT_ROOM) + 1 }], tallIn(FELT_ROOM) + 1).h > FELT_ROOM, 'tallIn is the most that fits');
  assert.equal(T, 3);
});

test('splitTall: a column over the room becomes even columns of the same chip, nothing lost', () => {
  const eight = [{ denom: DENOMS[0], n: 8 }, { denom: DENOMS[3], n: 1 }];
  assert.deepEqual(splitTall(eight, 6).map(c => `${c.n}x${c.denom.value}`), ['4x25000', '4x25000', '1x500']);
  assert.deepEqual(splitTall(eight, 8).map(c => c.n), [8, 1]);
  assert.deepEqual(splitTall([{ denom: DENOMS[0], n: 10 }], 4).map(c => c.n), [4, 3, 3]);
});

test('the Chips/BB switch changes only text: every placement is worked from both texts, so it is the same in either unit', () => {
  assert.deepEqual(unitTexts(1995, 10), ['1,995', '200 BB']);
  assert.deepEqual(unitTexts(995, 10), ['995', '99.5 BB']);
  assert.deepEqual(unitTexts(25000, 50, false), ['25,000', '500']);
  assert.equal(unitText(5, 10), '0.5 BB');
  assert.equal(unitText(1234, null), '1,234');
  const w = t => t.length * 7;
  for (const [a, bb] of [[5, 10], [1995, 10], [42, 2], [200000, 200]]) {
    const texts = unitTexts(a, bb), wide = Math.max(...texts.map(w));
    const inChips = seatGlyphAt(Math.max(w(texts[0]), wide), roomColumns(a, SEAT_GLYPH.room));
    const inBB = seatGlyphAt(Math.max(w(texts[1]), wide), roomColumns(a, SEAT_GLYPH.room));
    assert.deepEqual(inChips, inBB, `${a} at ${bb}: the glyph does not move`);
    assert.equal(betRowWidth(20, texts, w), betRowWidth(20, [...texts].reverse(), w), 'the bet row is as wide in either unit');
  }
});

test('the phone shows one chip for a bet: the highest chip the bet holds', () => {
  assert.equal(topChip(7), 5);
  assert.equal(topChip(30000), 25000);
  assert.equal(topChip(1), 1);
});
