import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { SCALE_FROM, settledValues } from './chartScale';
import { RATE_FROM } from './series';
import { MIN_HANDS } from './stats';

describe("the Trends chart's y-range", () => {
  it('is set by each line from its 100th hand, between the first drawn rate and the hands that stop being luck', () => {
    expect(SCALE_FROM).toBeGreaterThanOrEqual(RATE_FROM);
    expect(SCALE_FROM).toBeLessThan(MIN_HANDS);
  });

  it('holds every settled value in view', () => {
    expect(settledValues([[[100, 5], [120, -3]], [[110, 40]]])).toEqual([5, -3, 40]);
    expect(settledValues([])).toEqual([]);
  });

  it('is what the wide chart keeps whole and where it pins earlier values to the edge, the phone chart unchanged', () => {
    const src = readFileSync(new URL('../components/CumulativeChart.tsx', import.meta.url), 'utf8');
    expect(src).toContain('...(compact ? [] : settledValues(inView))]');
    expect(src).toContain('const settle = compact ? RATE_FROM : SCALE_FROM;');
    expect(src).toContain('[[settle, 0]]');
  });
});
