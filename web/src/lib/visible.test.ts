import { describe, expect, it } from 'vitest';
import { checkVisible, intersectingNow } from './visible';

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

describe('whether an observed element is on screen now', () => {
  it('goes by the latest of the entries a busy browser hands over in one batch', () => {
    expect(intersectingNow([{ isIntersecting: false }, { isIntersecting: true }])).toBe(true);
    expect(intersectingNow([{ isIntersecting: true }, { isIntersecting: false }])).toBe(false);
  });

  it('goes by the one entry when there is one, and counts no entry as off screen', () => {
    expect(intersectingNow([{ isIntersecting: true }])).toBe(true);
    expect(intersectingNow([{ isIntersecting: false }])).toBe(false);
    expect(intersectingNow([])).toBe(false);
  });
});
