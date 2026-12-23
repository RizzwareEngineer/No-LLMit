import { describe, expect, it } from 'vitest';
import { ALL_SMALL, type TileState, type TileStep, clickCounts, placeOf, roomMarks, scrollsIn, tileStep } from './tiles';

const play = (steps: TileStep[], from: TileState = ALL_SMALL) => steps.reduce(tileStep, from);
const open = (tile: 'race' | 'stats-table' | 'pairwise'): TileStep => ({ type: 'open', tile, pointer: [5, 5] });
const CLOSE: TileStep = { type: 'close', pointer: [5, 5] };
const OPENING = play([open('stats-table')]);
const LANDED = play([{ type: 'grown', at: 500 }], OPENING);
const OPEN = play([{ type: 'settled', at: 880 }], LANDED);
const FADING = play([CLOSE], OPEN);
const CLOSING = play([{ type: 'faded' }], FADING);
const CLOSED = play([{ type: 'settled', at: 2000 }], CLOSING);
const EVERY = { ALL_SMALL, OPENING, LANDED, OPEN, FADING, CLOSING, CLOSED };

describe('a tile of the statistics', () => {
  it('opens in front, scrolls once it has grown, and rests', () => {
    expect(OPENING).toMatchObject({ tile: 'stats-table', front: 'stats-table', phase: 'opening' });
    expect(scrollsIn(OPENING, 'stats-table')).toBe(false);
    expect(LANDED.phase).toBe('opened');
    expect(scrollsIn(LANDED, 'stats-table')).toBe(true);
    expect(scrollsIn(LANDED, 'pairwise')).toBe(false);
    expect(OPEN).toMatchObject({ tile: 'stats-table', phase: 'rest' });
  });

  it('fades before it shrinks, and stays in front of the others while it does and afterwards', () => {
    expect(FADING).toMatchObject({ tile: 'stats-table', phase: 'fading' });
    expect(CLOSING).toMatchObject({ tile: null, front: 'stats-table', phase: 'closing' });
    expect(CLOSED).toMatchObject({ tile: null, front: 'stats-table', phase: 'rest' });
  });

  it('covers the other two while one is open', () => {
    expect((['race', 'stats-table', 'pairwise'] as const).map(t => placeOf(OPENING, t))).toEqual(['covered', 'open', 'covered']);
    expect((['race', 'stats-table', 'pairwise'] as const).map(t => placeOf(CLOSING, t))).toEqual(['small', 'small', 'small']);
  });

  it('takes no second opening, of the same tile or another, until it is closed and at rest', () => {
    for (const [name, s] of Object.entries({ OPENING, LANDED, OPEN, FADING, CLOSING })) for (const tile of ['stats-table', 'pairwise'] as const) expect(tileStep(s, open(tile)), name).toBe(s);
    expect(tileStep(CLOSED, open('pairwise'))).toMatchObject({ tile: 'pairwise', front: 'pairwise', phase: 'opening' });
  });

  it('closes on Escape only when it is open and at rest', () => {
    for (const [name, s] of Object.entries({ ALL_SMALL, OPENING, LANDED, FADING, CLOSING, CLOSED })) expect(tileStep(s, CLOSE), name).toBe(s);
    expect(tileStep(OPEN, CLOSE).phase).toBe('fading');
  });

  it('ignores a report that comes twice or too late: the end of the growing, of the fading and of the way', () => {
    for (const s of [ALL_SMALL, LANDED, OPEN, FADING, CLOSING]) expect(tileStep(s, { type: 'grown', at: 9000 })).toBe(s);
    for (const s of [ALL_SMALL, OPENING, LANDED, OPEN, CLOSING]) expect(tileStep(s, { type: 'faded' })).toBe(s);
    for (const s of [ALL_SMALL, OPENING, OPEN, FADING]) expect(tileStep(s, { type: 'settled', at: 9000 })).toBe(s);
  });

  it('drops a click made while it moves, also when the browser handles it afterwards, and counts one made while its header fades in', () => {
    for (const s of [OPENING, FADING, CLOSING]) expect(clickCounts(s, 1e9)).toBe(false);
    expect([499, 500].map(at => clickCounts(LANDED, at))).toEqual([false, true]);
    expect([499, 500].map(at => clickCounts(OPEN, at))).toEqual([false, true]);
    expect([1999, 2000].map(at => clickCounts(CLOSED, at))).toEqual([false, true]);
    expect(clickCounts(ALL_SMALL, 0)).toBe(true);
  });

  it('gets small at once when the statistics leave the window, and an opening under way still ends', () => {
    expect(tileStep(OPEN, { type: 'out of sight' })).toMatchObject({ tile: null, phase: 'rest' });
    expect(tileStep(ALL_SMALL, { type: 'out of sight' })).toBe(ALL_SMALL);
    expect(play([{ type: 'out of sight' }, { type: 'grown', at: 500 }, { type: 'settled', at: 880 }], OPENING)).toMatchObject({ tile: null, phase: 'rest' });
  });

  it('keeps the last page step that came while it moved, and takes none at rest', () => {
    const down = () => {}, up = () => {};
    const waiting = play([{ type: 'wait', run: up }, { type: 'wait', run: down }], OPENING);
    expect(waiting.waiting).toBe(down);
    const rested = play([{ type: 'grown', at: 500 }, { type: 'settled', at: 880 }], waiting);
    expect(rested.waiting).toBe(down);
    expect(tileStep(rested, { type: 'waited' }).waiting).toBeNull();
    for (const s of [ALL_SMALL, OPEN, CLOSED]) expect(tileStep(s, { type: 'wait', run: down })).toBe(s);
  });

  it('marks nothing under the mouse until the mouse has really moved, and leaves Trends out of it', () => {
    expect(tileStep(OPEN, { type: 'pointer moved', to: [5, 5] })).toBe(OPEN);
    expect(roomMarks(OPEN)['data-still']).toBe('');
    expect(roomMarks(tileStep(OPEN, { type: 'pointer moved', to: [5, 6] }))['data-still']).toBeNull();
    expect(play([open('race')]).stillAt).toBeNull();
    expect(play([{ type: 'pointer moved', to: [NaN, NaN] }], play([{ type: 'open', tile: 'pairwise', pointer: [NaN, NaN] }])).stillAt).toBeNull();
  });

  it('names where it goes for as long as it moves, and hides what fades only while it does', () => {
    expect(Object.fromEntries(Object.entries(EVERY).map(([name, s]) => [name, [roomMarks(s)['data-glide'], roomMarks(s)['data-bare']]]))).toEqual({
      ALL_SMALL: [null, null], OPENING: ['stats-table', ''], LANDED: ['stats-table', null], OPEN: [null, null],
      FADING: ['overview', ''], CLOSING: ['overview', ''], CLOSED: [null, null],
    });
  });
});
