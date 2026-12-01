import { describe, expect, it } from 'vitest';
import { checkVisible } from './visible';

describe('the visibility check', () => {
  it('counts an element as visible in a browser without checkVisibility', () => {
    expect(checkVisible({}, { visibilityProperty: true })).toBe(true);
    expect(checkVisible({}, { opacityProperty: true })).toBe(true);
  });

  it("asks the browser's checkVisibility with the options given where it exists", () => {
    const asked: CheckVisibilityOptions[] = [];
    const el = { checkVisibility: (o?: CheckVisibilityOptions) => { asked.push(o!); return false; } };
    expect(checkVisible(el, { opacityProperty: true })).toBe(false);
    expect(asked).toEqual([{ opacityProperty: true }]);
    expect(checkVisible({ checkVisibility: () => true }, { visibilityProperty: true })).toBe(true);
  });
});
