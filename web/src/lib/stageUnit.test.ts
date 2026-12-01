import { describe, expect, it } from 'vitest';
import { FIXED_PARTS, SLIDE_EASE, clipOf, SLIDE_GAP, SLIDE_MS, SLIDING_UNIT, UNIT_BOXES, pushOf, slideKind, slides, unitBoxAttr, unitBoxOf } from './stageUnit';

const sliding = Object.values(SLIDING_UNIT).flat();

describe('the sliding unit of a table switch', () => {
  it('is the table with its Profits & Losses, API usage and caption, plus the per-table status items', () => {
    expect(SLIDING_UNIT.stage).toEqual(['table', 'profits', 'usage', 'caption']);
    expect(SLIDING_UNIT.status).toEqual(['hand', 'stakes', 'clock']);
  });

  it('leaves the header band, the page-wide status items and the Stats button fixed', () => {
    expect([...FIXED_PARTS].sort()).toEqual(['about', 'dpad', 'live', 'play', 'sound', 'stats', 'title', 'units']);
    for (const p of FIXED_PARTS) expect(slides(p)).toBe(false);
  });

  it('puts every part in exactly one place', () => {
    const all = [...sliding, ...FIXED_PARTS];
    expect(new Set(all).size).toBe(all.length);
    for (const p of sliding) expect(slides(p)).toBe(true);
  });

  it('names the box each sliding part rides in', () => {
    expect(unitBoxOf('profits')).toBe('stage');
    expect(unitBoxOf('clock')).toBe('status');
    expect(unitBoxOf('sound')).toBeNull();
    expect(UNIT_BOXES.map(unitBoxAttr)).toEqual(['data-unit-stage', 'data-unit-status']);
  });
});

describe('a push between two tables', () => {
  const box = { w: 1000, h: 600 };

  it('moves the outgoing unit away in the direction of travel and brings the incoming one from the other side', () => {
    expect(pushOf([1, 0], box)).toEqual({ out: ['none', `translate(${-(1000 + SLIDE_GAP.stage)}px, 0px)`], in: [`translate(${1000 + SLIDE_GAP.stage}px, 0px)`, 'none'] });
    expect(pushOf([0, -1], box)).toEqual({ out: ['none', `translate(0px, ${600 + SLIDE_GAP.stage}px)`], in: [`translate(0px, ${-(600 + SLIDE_GAP.stage)}px)`, 'none'] });
  });

  it('keeps the two units the same distance apart the whole way, so no frame is empty', () => {
    for (const v of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
      const p = pushOf(v, box, 0);
      const n = (s: string) => (s === 'none' ? [0, 0] : s.match(/-?\d+(\.\d+)?/g)!.map(Number));
      const gapStart = n(p.in[0]).map((a, i) => a - n(p.out[0])[i]);
      const gapEnd = n(p.in[1]).map((a, i) => a - n(p.out[1])[i]);
      expect(gapStart).toEqual(gapEnd);
      expect(Math.hypot(gapStart[0], gapStart[1])).toBe(v[0] ? box.w : box.h);
    }
  });

  it('leaves a wide gap between two stages and a status-sized gap between two status lines', () => {
    expect(SLIDE_GAP).toEqual({ stage: 48, status: 16 });
    expect(pushOf([1, 0], { w: 200, h: 20 }, SLIDE_GAP.status).in[0]).toBe('translate(216px, 0px)');
  });

  it('is an instant swap under reduced motion', () => {
    expect(slideKind(true)).toBe('swap');
    expect(slideKind(false)).toBe('push');
  });

  it('keeps the slide timing the table switch has always used', () => {
    expect(SLIDE_MS).toBe(380);
    expect(SLIDE_EASE).toBe('cubic-bezier(0.65, 0, 0.35, 1)');
  });
});

describe("the clip a sliding box gets", () => {
  it('keeps the page column edges and lets only shadows above and below show', () => {
    expect(clipOf('stage')).toBe('inset(-8px 0px)');
    expect(clipOf('status')).toBe('inset(-4px 0px)');
  });
});
