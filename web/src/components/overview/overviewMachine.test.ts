import { describe, expect, it } from 'vitest';
import { NO_OVERVIEW, type Way, type Wish, directionOf, hasOverview, onlyOverview, overviewSeen, reopens, tableOfArrows, tableOnStage, targetOf, textSeen, wayAfter, zoomOf } from './overviewMachine';

const KEYS = ['a', 'b', 'c', 'd'], ROWS = [['a', 'b'], ['c', 'd']];
const LANDING: Wish = { on: true, target: 'a', landing: true };
const OVERVIEW: Wish = { on: true, target: null, landing: false };
const OFF: Wish = { on: false, target: 'a', landing: true };
const open = (target: string): Wish => ({ on: true, target, landing: false });
const wish = (way: Way, w: Wish) => wayAfter(way, { kind: 'wish', ...w });
const done = (way: Way) => wayAfter(way, { kind: 'done' });
const land = (way: Way) => wayAfter(way, { kind: 'land' });
const rest = (w: Wish) => wish(NO_OVERVIEW, w);
const asked = (way: Way) => ({ stage: tableOnStage(way), arrows: tableOfArrows(way), overview: overviewSeen(way), only: onlyOverview(way), text: textSeen(way), zoom: zoomOf(way), reopens: reopens(way) });

describe('the way between all tables and one table', () => {
  it("aims at the address's table where it runs, or at any table while none is known yet", () => {
    expect(targetOf('b', KEYS)).toBe('b');
    expect(targetOf('zz', KEYS)).toBeNull();
    expect(targetOf(null, KEYS)).toBeNull();
    expect(targetOf('zz', [])).toBe('zz');
  });

  it('is first drawn at rest: on the landing table without ?t=, on its own table with it, and on all tables', () => {
    expect(rest(LANDING)).toEqual({ shown: 'a', move: null, landing: true, ready: false });
    expect(rest(open('b'))).toEqual({ shown: 'b', move: null, landing: false, ready: true });
    expect(rest(OVERVIEW)).toEqual({ shown: null, move: null, landing: false, ready: true });
    expect(asked(rest(LANDING))).toEqual({ stage: 'a', arrows: 'a', overview: false, only: false, text: true, zoom: null, reopens: null });
    expect(asked(rest(OVERVIEW))).toEqual({ stage: null, arrows: null, overview: true, only: true, text: false, zoom: null, reopens: null });
  });

  it('goes from all tables to a table: it grows out of its cell, then its text and the arrows come', () => {
    const grow = wish(rest(OVERVIEW), open('b')), fill = done(grow), there = done(fill);
    expect(grow.move).toEqual({ phase: 'grow', from: null, to: 'b' });
    expect(asked(grow)).toEqual({ stage: 'b', arrows: null, overview: true, only: false, text: false, zoom: 'in', reopens: null });
    expect(fill.move?.phase).toBe('fill');
    expect(asked(fill)).toEqual({ stage: 'b', arrows: 'b', overview: true, only: false, text: true, zoom: 'in', reopens: null });
    expect(there).toEqual(rest(open('b')));
  });

  it('goes back to all tables: it waits, loses its text, then shrinks, and a click on it opens it again only once its text goes', () => {
    const hold = wish(rest(open('b')), OVERVIEW), empty = done(hold), shrink = done(empty);
    expect([hold, empty, shrink].map(w => w.move)).toEqual(['hold', 'empty', 'shrink'].map(phase => ({ phase, from: 'b', to: null })));
    expect(asked(hold)).toEqual({ stage: 'b', arrows: 'b', overview: true, only: false, text: true, zoom: 'out', reopens: null });
    for (const w of [empty, shrink]) expect(asked(w)).toEqual({ stage: 'b', arrows: 'b', overview: true, only: false, text: false, zoom: 'out', reopens: 'b' });
    expect(done(shrink)).toEqual(rest(OVERVIEW));
  });

  it('goes from table to table by a push toward its place on the grid, with the old table on stage until its picture is taken', () => {
    const leave = wish(rest(open('a')), open('b')), push = done(leave);
    expect([leave.move?.phase, push.move?.phase]).toEqual(['leave', 'push']);
    expect(asked(leave)).toEqual({ stage: 'a', arrows: 'a', overview: false, only: false, text: true, zoom: null, reopens: null });
    expect(asked(push)).toEqual({ stage: 'b', arrows: 'a', overview: false, only: false, text: true, zoom: null, reopens: null });
    expect(done(push)).toEqual(rest(open('b')));
    expect([directionOf(ROWS, 'a', 'b'), directionOf(ROWS, 'b', 'a'), directionOf(ROWS, 'a', 'c'), directionOf(ROWS, 'c', 'a'), directionOf(ROWS, 'b', 'c')])
      .toEqual([[1, 0], [-1, 0], [0, 1], [0, -1], [-1, 1]]);
    expect(directionOf([], 'a', 'b')).toEqual([1, 0]);
  });

  it('ends the running move before it follows a new wish', () => {
    const grow = wish(rest(OVERVIEW), open('b')), other = wish(grow, open('c'));
    expect(other).toBe(grow);
    const there = done(done(other));
    expect(there.shown).toBe('b');
    expect(wish(there, open('c')).move).toEqual({ phase: 'leave', from: 'b', to: 'c' });
    const shrink = done(done(wish(rest(open('b')), OVERVIEW)));
    expect(wish(done(wish(shrink, open('b'))), open('b')).move).toEqual({ phase: 'grow', from: null, to: 'b' });
  });

  it('is there at once where nothing moves, as with reduced motion', () => {
    expect(land(wish(rest(OVERVIEW), open('b')))).toEqual(rest(open('b')));
    expect(land(wish(rest(open('b')), OVERVIEW))).toEqual(rest(OVERVIEW));
    expect(land(done(wish(rest(open('b')), open('c'))))).toEqual(rest(open('c')));
  });

  it('keeps the landing as the landing until it has shrunk, and makes a table opened on the landing address the landing', () => {
    const hold = wish(rest(LANDING), OVERVIEW);
    expect(hold).toMatchObject({ landing: true, ready: true });
    expect(wish(done(done(done(hold))), OVERVIEW)).toEqual(rest(OVERVIEW));
    expect(wish(rest(OVERVIEW), LANDING)).toMatchObject({ landing: true, move: { phase: 'grow', to: 'a' } });
  });

  it('leaves a table that stops while it is open for the default table, or for all tables', () => {
    const at = (param: string, running: string[], fallback: string | null) => targetOf(param, running) ?? fallback;
    expect(wish(rest(open('b')), { on: true, target: at('b', ['a', 'c'], 'a'), landing: false }).move).toEqual({ phase: 'leave', from: 'b', to: 'a' });
    expect(wish(rest(open('b')), { on: true, target: at('b', ['a', 'c'], null), landing: false }).move).toEqual({ phase: 'hold', from: 'b', to: null });
  });

  it('forgets everything but the drawn overview when only one table is left or the window becomes a phone, also in the middle of a move', () => {
    expect(rest(OFF)).toBe(NO_OVERVIEW);
    expect(asked(NO_OVERVIEW)).toEqual({ stage: null, arrows: null, overview: false, only: false, text: true, zoom: null, reopens: null });
    const off = wish(wish(rest(OVERVIEW), open('b')), OFF);
    expect(off).toEqual({ ...NO_OVERVIEW, ready: true });
    expect([hasOverview(off), hasOverview(rest(LANDING)), hasOverview(rest(OVERVIEW))]).toEqual([false, true, true]);
    expect(wish(off, OFF)).toBe(off);
    expect(done(off)).toBe(off);
  });

  it('draws the overview ahead of time once the pointer comes near', () => {
    const warm = wayAfter(rest(LANDING), { kind: 'warm' });
    expect(warm).toEqual({ ...rest(LANDING), ready: true });
    expect(wayAfter(warm, { kind: 'warm' })).toBe(warm);
    expect(wish(warm, LANDING)).toBe(warm);
  });

  it('settles where the address says after every order of wishes and ends, and the same wish twice changes nothing', () => {
    let seed = 7;
    const rnd = (n: number) => { seed = (seed * 1103515245 + 12345) % 2 ** 31; return seed % n; };
    for (let run = 0; run < 2000; run++) {
      let address: string | null = rnd(2) ? null : KEYS[rnd(4)], way = NO_OVERVIEW;
      const settle = () => {
        const w = { on: true, target: targetOf(address, KEYS), landing: false };
        way = wish(way, w);
        expect(wish(way, w)).toBe(way);
      };
      settle();
      for (let k = 0; k < 12; k++) {
        const r = rnd(5);
        if (r === 0) address = KEYS[rnd(4)];
        else if (r === 1) address = null;
        else if (r === 2) address = 'gone';
        else way = done(way);
        settle();
      }
      for (let k = 0; k < 10 && way.move; k++) { way = done(way); settle(); }
      expect(way.move, `run ${run} still moves`).toBeNull();
      expect(way.shown, `run ${run} settled on ${way.shown}, the address says ${address}`).toBe(targetOf(address, KEYS));
    }
  });
});
