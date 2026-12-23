import { describe, expect, it } from 'vitest';
import { partOnTable, tableMarks } from './highlight';

const players = [{ name: 'A' }, { name: '' }, { name: 'B' }];
const inside = (...found: string[]) => ({ closest: (sel: string) => (found.includes(sel) ? {} : null) }) as unknown as Element;

describe('the marks on the table', () => {
  it('ring every taken seat on step 1 until a part of the prompt is pointed at', () => {
    expect(tableMarks(1, null, 2, players)).toEqual({ step: 1, marks: [], dim: false, seats: [0, 2] });
    expect(tableMarks(1, 'blinds', 2, players)).toEqual({ step: 1, marks: [{ sel: '[data-blinds]', part: 'blinds', look: 'part' }], dim: true, seats: [] });
  });

  it('mark the caption on step 2, its reason alone when that is pointed at, and nothing on the steps without a table', () => {
    expect(tableMarks(2, null, 2, players)).toMatchObject({ marks: [{ part: 'box' }], dim: false, seats: [] });
    expect(tableMarks(2, 'reason', 2, players)).toMatchObject({ marks: [{ part: 'reason' }], dim: true, seats: [] });
    for (const step of [3, 4] as const) expect(tableMarks(step, null, 2, players)).toEqual({ step, marks: [], dim: false, seats: [] });
  });

  it('read the pointed part from the table on step 1 and from the caption on step 2', () => {
    expect(partOnTable(1, inside('[data-blinds]'), 2)).toBe('blinds');
    expect(partOnTable(1, inside('[data-caption]'), 2)).toBeNull();
    expect(partOnTable(2, inside('[data-caption]'), 2)).toBe('reason');
    expect(partOnTable(2, inside('[data-blinds]'), 2)).toBeNull();
    expect(partOnTable(3, inside('[data-caption]'), 2)).toBeNull();
  });
});
