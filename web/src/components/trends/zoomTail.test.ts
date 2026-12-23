import { describe, expect, it } from 'vitest';
import { zoomTail, zoomed } from './zoomTail';

describe('the tail of a zoom', () => {
  it('holds the decaying tail of a zoom, lets a new scroll through as soon as it grows, and never holds a plain scroll after a pause', () => {
    let z = zoomed(1000), held: boolean;
    [z, held] = zoomTail(z, 1010, 20);
    expect(held).toBe(true);
    [z, held] = zoomTail(z, 1020, 10);
    expect(held).toBe(true);
    [z, held] = zoomTail(z, 1030, 30);
    expect(held).toBe(false);
    [, held] = zoomTail(z, 1040, 5);
    expect(held).toBe(false);
    [, held] = zoomTail(zoomed(1000), 2000, 1);
    expect(held).toBe(false);
  });
});
