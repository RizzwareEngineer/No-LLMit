import { describe, expect, it } from 'vitest';
import { WHY_MS } from '@/lib/whyReplay';
import { LIFT_MS, holdFrames, zoomAt, zoomFrames, zoomOf } from './whyLift';

describe('the lift of the seat', () => {
  const table = { x: 100, y: 50, w: 1000, h: 500 }, seat = { x: 200, y: 100, w: 100, h: 50 };

  it('grows the seat to the first edge it meets, with its centre in the middle of the table', () => {
    const z = zoomOf(seat, table);
    expect(z.scale).toBe(6);
    const shown = (o: number, c: number, len: number) => o * len + (c - o * len) * z.scale;
    expect(shown(z.ox, 150, 1000)).toBeCloseTo(500);
    expect(shown(z.oy, 75, 500)).toBeCloseTo(250);
  });

  it('never makes a seat smaller', () => {
    expect(zoomOf({ ...table }, table)).toEqual({ ox: 0.5, oy: 0.5, scale: 1 });
  });

  it('clips nothing at rest, starts and ends at rest, and holds the full size in between', () => {
    const z = zoomOf(seat, table), frames = zoomFrames(z);
    expect(zoomAt(z, 1).clipPath).toBe('inset(0% 0% 0% 0%)');
    expect([frames[0], frames.at(-1)].map(f => [f!.scale, f!.offset])).toEqual([['1', 0], ['1', 1]]);
    expect(frames.filter(f => f.scale === '6').map(f => f.offset)).toEqual([WHY_MS.out / LIFT_MS, (WHY_MS.out + WHY_MS.big) / LIFT_MS]);
    for (let i = 1; i < frames.length; i++) expect(frames[i].offset!).toBeGreaterThanOrEqual(frames[i - 1].offset!);
  });

  it('holds what is around the seat hidden for as long as the seat is large', () => {
    expect(holdFrames({ filter: 'a' }, { filter: 'b' }).map(f => [f.filter, f.offset])).toEqual([['a', 0], ['b', WHY_MS.out / LIFT_MS], ['b', (WHY_MS.out + WHY_MS.big) / LIFT_MS], ['a', 1]]);
  });
});
