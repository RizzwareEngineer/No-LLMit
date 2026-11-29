import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DRAWN_MIN, NAV_MIN, NAV_SAFE, PILL_H, SMALLEST_PICTURE_K, clearance, downBand, minGap, navPlace, sideForm, upBand } from './navPlace.ts';

const W = { full: 150, compact: 90, round: 40 };
const room = (o = {}) => ({
  win: { left: 0, right: 1440 }, head: 130,
  table: { left: 200, top: 230, right: 1000, bottom: 640 },
  stage: { left: 200, top: 230, right: 1240, bottom: 760 },
  k: 1, ...o,
});
const near = (a, b, msg) => assert.ok(Math.abs(a - b) < 1e-9, `${msg}: ${a} vs ${b}`);

test('left and right: centred in the margin between the window edge and the stage, vertically on the table', () => {
  const r = room(), l = navPlace('left', r, W), rt = navPlace('right', r, W);
  near(l.left + l.width / 2, 100, 'left centre');
  near(rt.left + rt.width / 2, (1240 + 1440) / 2, 'right centre: after Profits & Losses');
  near(l.top + PILL_H / 2, 435, 'left on the table\'s middle');
  near(rt.top + PILL_H / 2, 435, 'right on the table\'s middle');
});

test('up: on the table\'s true centre, equal space above and below; down: under the caption, on the table\'s centre', () => {
  const r = room(), up = navPlace('up', r, W), down = navPlace('down', r, W);
  near(up.left + up.width / 2, 600, 'up centre x');
  near(up.top - r.head, r.table.top - (up.top + PILL_H), 'up: equal gaps');
  near(down.left + down.width / 2, 600, 'down centre x');
  near(down.top, r.stage.bottom + NAV_MIN + NAV_SAFE, 'down: under the caption, never between table and caption');
  assert.ok(down.top >= r.stage.bottom);
});

test('the compact form thresholds: full while it fits with 16px each side, then compact, then round', () => {
  assert.equal(sideForm(150 + 51, W, 1), 'full');
  assert.equal(sideForm(150 + 50, W, 1), 'compact');
  assert.equal(sideForm(90 + 51, W, 1), 'compact');
  assert.equal(sideForm(90 + 50, W, 1), 'round');
  assert.equal(sideForm(10, W, 1), 'round');
  assert.equal(navPlace('left', room({ stage: { left: 201, top: 230, right: 1239, bottom: 760 }, table: { left: 201, top: 230, right: 1001, bottom: 640 } }), W).form, 'full');
  assert.equal(navPlace('left', room({ stage: { left: 200, top: 230, right: 1240, bottom: 760 }, table: { left: 200, top: 230, right: 1000, bottom: 640 } }), W).form, 'compact');
  assert.equal(navPlace('right', room({ stage: { left: 200, top: 230, right: 1340, bottom: 760 } }), W).form, 'round');
});

test('16px drawn at every size and zoom: 24 of the picture\'s px (16.7 drawn on the smallest window, 1000x625), over the screen\'s own shrink, from the table, the panels and the caption', () => {
  assert.ok(NAV_MIN * SMALLEST_PICTURE_K >= DRAWN_MIN);
  near(minGap(0.5), 2 * (NAV_MIN + NAV_SAFE), 'a screen drawn half size: twice its px');
  near(minGap(1), NAV_MIN + NAV_SAFE, 'a little over against rounding');
  assert.ok(NAV_SAFE <= 2);
  near(upBand(1), PILL_H + 2 * (NAV_MIN + NAV_SAFE), 'up band');
  near(downBand(1, 16), NAV_MIN + NAV_SAFE + PILL_H + 16 + NAV_SAFE, 'down band');
  for (const k of [0.5, 0.694, 0.889, 1, 1.2]) for (const left of [140, 160, 200, 300]) {
    const r = room({ k, head: 230 - upBand(k), stage: { left, top: 230, right: 1440 - left, bottom: 760 }, table: { left, top: 230, right: left + 800, bottom: 640 } });
    const panels = [r.table, { left: r.table.right + 24, top: 230, right: r.stage.right, bottom: 640 }, { left, top: 656, right: r.stage.right, bottom: 760 }];
    for (const d of ['left', 'right', 'up', 'down']) {
      const s = navPlace(d, r, W);
      assert.ok(clearance(s, panels) * k * SMALLEST_PICTURE_K >= DRAWN_MIN || s.form === 'round', `${d} at k ${k}, stage at ${left}: ${clearance(s, panels) * k * SMALLEST_PICTURE_K}px drawn on the smallest window`);
    }
  }
});

test('the section clips its edge: a side pill is kept inside it and still 16px off the stage', () => {
  const r = room({ win: { left: -20, right: 1460 }, clip: { left: 0, right: 1440 }, stage: { left: 125, top: 230, right: 1315, bottom: 760 }, table: { left: 125, top: 230, right: 925, bottom: 640 } });
  const l = navPlace('left', r, W);
  assert.ok(l.left >= 0, 'inside the section');
  assert.ok(r.stage.left - (l.left + l.width) >= NAV_MIN, 'clear of the stage');
  assert.equal(l.form, 'compact');
});

test('the stage is the same whatever the neighbours: placement reads only the boxes, never which pills exist', () => {
  const r = room();
  assert.deepEqual(navPlace('left', r, W), navPlace('left', { ...r }, W));
  assert.deepEqual(navPlace('down', r, { ...W, compact: 10 }).top, navPlace('down', r, W).top);
});
