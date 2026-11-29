import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { GAP, PILL_H, SMALL_MIN, distance, navPlace } from './navPlace.ts';
import { stageScale } from './stageFit.ts';

const W = { full: 150, compact: 90 };
const box = (left, top, right, bottom) => ({ left, top, right, bottom });
const near = (a, b, msg) => assert.ok(Math.abs(a - b) < 1e-6, `${msg}: ${a} vs ${b}`);
const room = (o = {}) => ({
  win: box(0, 0, 1440, 900),
  table: box(200, 230, 1000, 640),
  stage: box(200, 230, 1240, 760),
  head: 130,
  status: box(420, 100, 1020, 124),
  corner: box(0, 16, 140, 56),
  stats: box(670, 800, 770, 840),
  avoid: [box(420, 100, 1020, 124), box(0, 16, 140, 56), box(1300, 16, 1440, 56), box(670, 800, 770, 840)],
  k: 1,
  ...o,
});
const sideRoom = margin => room({ stage: box(margin, 230, 1440 - margin, 760), table: box(margin, 230, margin + 800, 640) });
const pillBox = s => box(s.left, s.top, s.left + s.width, s.top + s.height);
const within = (s, a, b) => s.left >= a - 1e-6 && s.left + s.width <= b + 1e-6;

test('the stage fit has no pill parameter: stageScale takes the window, the chrome and the stage only', () => {
  assert.equal(stageScale.length, 5);
  const src = readFileSync(new URL('./stageFit.ts', import.meta.url), 'utf8');
  assert.match(src, /export function stageScale\(W: number, H: number, chrome: number, sw: number, sh: number\)/);
  assert.doesNotMatch(src, /nav|pill|gutter|band/i);
  const page = readFileSync(new URL('../app/page.tsx', import.meta.url), 'utf8');
  const fit = page.slice(page.indexOf('function fitStage('), page.indexOf('\n}\n', page.indexOf('function fitStage(')));
  assert.match(fit, /^function fitStage\(phone: string, scale: typeof stageScale\) \{/);
  assert.doesNotMatch(fit, /nav|pill|gutter|band|data-nav/i);
  assert.doesNotMatch(page, /data-nav-room/);
});

test('stageScale: the same window gives the same stage, between the floor and the cap', () => {
  assert.deepEqual(stageScale(1440, 900, 230, 1264, 629), stageScale(1440, 900, 230, 1264, 629));
  near(stageScale(1440, 900, 230, 1264, 629)[0], Math.floor(Math.min(1440 / 1264, 670 / 629) * 1000) / 1000, 'fit');
  assert.deepEqual(stageScale(4000, 3000, 230, 1264, 629), [1.25, 1]);
  const [z, k] = stageScale(900, 900, 230, 1264, 629);
  assert.equal(z, 0.75);
  assert.ok(k < 1);
});

test('left and right: the form steps down with the margin, full, compact, arrow, small arrow', () => {
  const cases = [
    [300, 'full'], [150 + 2 * GAP, 'full'], [150 + 2 * GAP - 1, 'compact'], [90 + 2 * GAP, 'compact'],
    [90 + 2 * GAP - 1, 'round'], [PILL_H + 2 * GAP, 'round'], [PILL_H + 2 * GAP - 1, 'small'], [SMALL_MIN + 2 * GAP, 'small'],
    [SMALL_MIN + 2, 'small'], [SMALL_MIN, 'small'],
  ];
  for (const [m, form] of cases) for (const dir of ['left', 'right']) {
    const r = sideRoom(m), s = navPlace(dir, r, W);
    assert.equal(s.form, form, `${dir} in a ${m}px margin`);
    const [a, b] = dir === 'left' ? [r.win.left, r.stage.left] : [r.stage.right, r.win.right];
    assert.ok(within(s, a, b), `${dir} in a ${m}px margin: inside it`);
    near(s.left + s.width / 2, (a + b) / 2, `${dir} centred in its margin`);
    near(s.top + s.height / 2, (r.table.top + r.table.bottom) / 2, `${dir} on the table's middle`);
    assert.ok(s.height >= SMALL_MIN && s.height <= PILL_H);
    if (m >= s.width + 2 * GAP) assert.ok(distance(pillBox(s), r.stage) >= GAP - 1e-6, `${dir}: ${GAP}px off the stage where the margin allows`);
    assert.equal(s.where, 'margin');
  }
});

test('the small arrow grows with the margin up to the round pill and never under 28px', () => {
  for (const m of [SMALL_MIN, 35, 44, 50, 55]) {
    const s = navPlace('left', sideRoom(m), W);
    near(s.width, Math.max(SMALL_MIN, Math.min(PILL_H, m - 2 * GAP)), `a ${m}px margin`);
    near(s.width, s.height, 'round');
  }
});

test('no margin at all: a small arrow at the window edge, off every seat', () => {
  const seats = [box(0, 300, 200, 428), box(0, 428, 200, 556)];
  const r = room({ stage: box(0, 230, 1440, 760), table: box(0, 230, 1000, 640), avoid: seats });
  const s = navPlace('left', r, W);
  assert.equal(s.form, 'small');
  assert.equal(s.where, 'edge');
  near(s.left, 0, 'at the window edge');
  assert.ok(!seats.some(b => distance(pillBox(s), b) < 0.01 && !(pillBox(s).bottom <= b.top || pillBox(s).top >= b.bottom)), 'over no seat');
});

test('the k of the screen: gaps are 8px drawn', () => {
  const r = { ...sideRoom(150 + 2 * GAP / 0.5 - 1), k: 0.5 };
  assert.equal(navPlace('left', r, W).form, 'compact');
});

test('up: in the gap over the table when there is one, centred on the table; else on the status row\'s line, off the header', () => {
  const r = room({ head: 130, table: box(200, 230, 1000, 640) });
  const s = navPlace('up', r, W);
  assert.equal(s.form, 'full');
  assert.equal(s.where, 'gap');
  near(s.left + s.width / 2, 600, 'on the table\'s centre');
  near(s.top - 130, 230 - (s.top + s.height), 'centred in the gap');
  const tight = room({ head: 124, table: box(200, 160, 1000, 570), stage: box(200, 160, 1240, 700) });
  const t = navPlace('up', tight, W);
  assert.equal(t.where, 'status');
  assert.ok(t.left >= 1020 + 2 * GAP - 1e-6, 'after the status row\'s end');
  assert.ok(t.top + t.height <= 160, 'not into the table');
  assert.ok(tight.avoid.every(a => distance(pillBox(t), a) >= GAP - 1e-6), 'clear of the header');
  const mid = navPlace('up', room({ head: 124, table: box(200, 124 + SMALL_MIN + 2 * GAP, 1000, 600) }), W);
  assert.equal(mid.form, 'small');
  assert.equal(mid.where, 'gap');
});

test('up with the status row reaching both window edges: beside All tables', () => {
  const r = room({ head: 124, table: box(200, 140, 1000, 550), status: box(0, 100, 1440, 124), avoid: [box(0, 100, 1440, 124), box(0, 16, 140, 56)] });
  const s = navPlace('up', r, W);
  assert.equal(s.where, 'corner');
  assert.ok(s.left >= 140 + GAP);
});

test('down: under the caption in a gap, else on the Stats line clear of Stats, on the table\'s centre where it fits', () => {
  const g = navPlace('down', room({ stats: box(670, 840, 770, 880), avoid: [box(670, 840, 770, 880)] }), W);
  assert.equal(g.where, 'gap');
  assert.ok(g.top >= 760 + GAP - 1e-6 && g.top + g.height <= 840 - GAP + 1e-6);
  const r = room({ stage: box(200, 230, 1240, 776) }), s = navPlace('down', r, W);
  assert.equal(s.where, 'stats');
  assert.equal(s.form, 'compact');
  near(s.left + s.width / 2, 600, 'on the table\'s centre');
  assert.ok(distance(pillBox(s), r.stats) >= GAP - 1e-6, 'off Stats');
  const c = room({ stage: box(600, 230, 1240, 776), table: box(600, 230, 1000, 640) }), cs = navPlace('down', c, W);
  assert.ok(distance(pillBox(cs), c.stats) >= GAP - 1e-6, 'moved off Stats');
  assert.ok(cs.left >= c.stats.right, "moved away from Stats, on the table's side");
});

test('every pill is inside the window over a range of windows', () => {
  for (const m of [0, 10, 28, 40, 60, 90, 120, 200]) for (const d of ['left', 'right', 'up', 'down']) {
    const s = navPlace(d, sideRoom(m), W), b = pillBox(s);
    assert.ok(b.left >= -1e-6 && b.right <= 1440 + 1e-6 && b.top >= 0 && b.bottom <= 900, `${d} at ${m}`);
  }
});
