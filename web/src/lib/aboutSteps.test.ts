import { describe, expect, it } from 'vitest';
import { STEPS, WAITLIST_STEP, detailAfter, sheetSide, stepInfo } from './aboutSteps';

describe('the walkthrough steps', () => {
  it('are four, in order, each one sentence', () => {
    expect(STEPS.map(s => s.title)).toEqual([
      'Every model gets the same system prompt and user prompt.',
      'Every model sends back one standard reply.',
      'Every hand is recorded in an open-source dataset.',
      'Every hand is used to benchmark each model.',
    ]);
    for (const s of STEPS) expect(s.title.match(/[.!?](\s|$)/g)).toHaveLength(1);
    expect(STEPS.map(s => s.n)).toEqual([1, 2, 3, 4]);
    for (const s of STEPS) expect(stepInfo(s.n)).toBe(s);
  });

  it('show one picture each: the live table, then the dataset, then the stats', () => {
    expect(STEPS.map(s => s.picture)).toEqual(['table', 'table', 'dataset', 'stats']);
  });

  it('each name one detail, opened from the picture', () => {
    expect(STEPS.map(s => s.detail)).toEqual(['See the prompts', 'See the reply', 'See one row', 'How to read this']);
  });

  it('cover only part of the table with a detail so the lit part stays in view, and all of the dataset and the stats', () => {
    expect(STEPS.map(s => s.cover)).toEqual(['side', 'side', 'whole', 'whole']);
  });

  it('keep the waitlist with the dataset step', () => {
    expect(stepInfo(WAITLIST_STEP).picture).toBe('dataset');
  });
});

describe('a step’s detail', () => {
  it('opens and closes from its action', () => {
    const open = detailAfter(null, { kind: 'toggle', step: 1 });
    expect(open).toBe(1);
    expect(detailAfter(open, { kind: 'toggle', step: 1 })).toBeNull();
  });

  it('closes from its close button and from Escape', () => {
    const open = detailAfter(null, { kind: 'toggle', step: 3 });
    expect(detailAfter(open, { kind: 'close', step: 3 })).toBeNull();
    expect(detailAfter(open, { kind: 'escape', step: 3 })).toBeNull();
  });

  it('ignores a close meant for another step', () => {
    const open = detailAfter(null, { kind: 'toggle', step: 3 });
    expect(detailAfter(open, { kind: 'close', step: 4 })).toBe(open);
    expect(detailAfter(null, { kind: 'escape', step: 4 })).toBeNull();
  });

  it('opens on another step by moving there, and closes when the step changes', () => {
    const one = detailAfter(null, { kind: 'toggle', step: 1 });
    expect(detailAfter(one, { kind: 'toggle', step: 2 })).toBe(2);
    expect(detailAfter(one, { kind: 'step', step: 2 })).toBeNull();
    expect(detailAfter(one, { kind: 'step', step: 1 })).toBe(one);
    expect(detailAfter(null, { kind: 'step', step: 2 })).toBeNull();
  });
});

describe('a detail over the table', () => {
  it('opens on the side away from the acting model, so its seat stays in view', () => {
    expect(sheetSide(120, 800)).toBe('right');
    expect(sheetSide(640, 800)).toBe('left');
  });

  it('opens on the left when no model is acting or the frame has no size', () => {
    expect(sheetSide(null, 800)).toBe('left');
    expect(sheetSide(120, 0)).toBe('left');
  });
});
