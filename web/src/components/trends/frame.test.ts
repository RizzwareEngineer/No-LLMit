import { describe, expect, it } from 'vitest';
import { deskSize, frameOf, lineEnd, pathOf, phoneSize, placeLabels, settledPath } from './frame';

const frame = frameOf(deskSize({ width: 1220, height: 538 }, 68), 120, [0, 100], [-10, 10]);
const end = (name: string, value: number, hand = 100) => lineEnd(frame, { name, line: [[0, 0], [hand, value]], opacity: 1 }, 0, String);

describe('the size of the plot', () => {
  it('scales the picture on a computer and widens it when the box is flat', () => {
    expect(deskSize({ width: 610, height: 900 }, 68)).toMatchObject({ scale: 0.5, width: 1220 });
    expect(deskSize({ width: 2440, height: 538 }, 68)).toMatchObject({ scale: 1, width: 2440 });
    expect(deskSize({ width: 0, height: 0 }, 68)).toMatchObject({ unit: 1, width: 1220 });
  });

  it('fills the box on a phone and keeps a least height', () => {
    expect(phoneSize({ width: 360, height: 500 }, 68)).toMatchObject({ scale: 1, width: 360, height: 432 });
    expect(phoneSize({ width: 360, height: 90 }, 68).height).toBeCloseTo((360 * 470) / 1220);
  });
});

describe('frameOf', () => {
  it('puts the first and the last hand, and the highest and the lowest value, at its edges', () => {
    expect([frame.x(0), frame.x(100), frame.y(10), frame.y(-10)]).toEqual([frame.left, frame.right, frame.top, frame.bottom]);
  });

  it('draws one hand and one value without dividing by zero', () => {
    const one = frameOf(phoneSize({ width: 360, height: 500 }, 68), 0, [5, 5], [2, 2]);
    expect([one.x(5), one.y(2)]).toEqual([one.left, one.top]);
  });
});

describe('the ends of the lines', () => {
  it('stay at the edge of the plot, and tell on which side the value lies beyond it', () => {
    expect([end('A', 0).beyond, end('A', 99).beyond, end('A', -99).beyond]).toEqual([0, -1, 1]);
    expect([end('A', 99).y, end('A', -99).y]).toEqual([frame.top, frame.bottom]);
  });

  it('appear as the line grows', () => {
    expect([end('A', 0, 0).opacity, end('A', 0).opacity]).toEqual([0, 1]);
  });

  it('get labels that do not lie over each other', () => {
    const [a, b] = placeLabels(frame, [end('A', 1), end('B', 1)]);
    expect(b.labelY - a.labelY).toBeGreaterThanOrEqual(frame.label.height);
    expect(placeLabels(frame, [end('A', 1)])[0].labelY).toBeCloseTo(frame.y(1));
    expect(placeLabels(frame, [])).toEqual([]);
  });
});

it('settledPath keeps early hands inside the plot and leaves the rest', () => {
  expect(settledPath(frame, [[0, 500], [50, 5], [100, 500]], 50)).toBe(pathOf(frame, [[0, 10], [50, 5], [100, 500]]));
  expect(pathOf(frame, [])).toBe('');
});
