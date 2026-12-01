import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { digitsAs, labelRoom, labelWidth, widestValue } from './endLabels';

describe("the Trends chart's end labels", () => {
  it('measure figures by their widest digit so the room only moves when a figure gains a digit', () => {
    expect(digitsAs('−1,087')).toBe('−8,888');
    expect(widestValue(['+75', '−1,403'])).toBe('−8,888');
    expect(widestValue(['+75'], '+8,888')).toBe('+8,888');
  });

  it('are as wide as their parts', () => {
    expect(labelWidth({ rank: 1, logo: 2, name: 3, value: 4, gaps: 5 })).toBe(15);
  });

  it('take the room of the longest label and the gap, never more than the cap', () => {
    expect(labelRoom([120, 160, 90], 10, 300)).toBe(170);
    expect(labelRoom([400], 10, 300)).toBe(300);
    expect(labelRoom([], 10, 300)).toBe(10);
  });

  it('size the plot of the tile and the card from the labels drawn', () => {
    const src = readFileSync(new URL('../components/CumulativeChart.tsx', import.meta.url), 'utf8');
    expect(src).toContain('labelRoom([labelW], PILL_GAP + PILL_SLACK, PILL_ROOM * u)');
    expect(src).toContain('const right = race && !compact ? 0 : 12;');
  });
});
