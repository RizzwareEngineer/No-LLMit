import { describe, expect, it } from 'vitest';
import { viewAfterKey, waitlistJump } from './aboutViews';
import { stepInfo } from './aboutSteps';

describe('a key pressed on the About tabs', () => {
  it('moves along the views on the arrows, wrapping at the ends, to the first on Home and the last on End, and leaves it for any other key', () => {
    const cases = [
      ['how', 'ArrowRight', 'why'], ['why', 'ArrowRight', 'next'], ['next', 'ArrowRight', 'how'],
      ['next', 'ArrowLeft', 'why'], ['why', 'ArrowLeft', 'how'], ['how', 'ArrowLeft', 'next'],
      ['how', 'Home', 'how'], ['next', 'Home', 'how'], ['how', 'End', 'next'], ['why', 'End', 'next'],
      ['why', 'ArrowUp', null], ['why', 'ArrowDown', null], ['why', 'Enter', null], ['why', ' ', null], ['why', 'Tab', null], ['why', 'a', null],
    ] as const;
    for (const [view, key, to] of cases) expect(viewAfterKey(view, key), `${view} ${key}`).toBe(to);
  });
});

describe('the dataset waitlist link in Next', () => {
  it('lands on the step that shows the dataset and its waitlist', () => {
    expect(stepInfo(waitlistJump().step).picture).toBe('dataset');
  });
});
