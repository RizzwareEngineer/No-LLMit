import { describe, expect, it } from 'vitest';
import { type Anim, nextAnim, stageKeyOf, targetOf } from './overviewMachine';

const KEYS = ['a', 'b', 'c', 'd'];

describe("the tables overview's machine", () => {
  it("targets the URL's table, and none for a key no table has", () => {
    expect(targetOf('b', KEYS)).toBe('b');
    expect(targetOf('zz', KEYS)).toBeNull();
    expect(targetOf(null, KEYS)).toBeNull();
    expect(targetOf('zz', [])).toBe('zz');
  });

  it('takes one step toward the target: in, out or a slide the way it lies on the grid', () => {
    expect(nextAnim(1, 'a', 'a', KEYS, 2)).toBeNull();
    expect(nextAnim(1, null, null, KEYS, 2)).toBeNull();
    expect(nextAnim(1, null, 'c', KEYS, 2)).toEqual({ id: 1, kind: 'in', from: null, to: 'c', v: [0, 0] });
    expect(nextAnim(1, 'c', null, KEYS, 2)).toEqual({ id: 1, kind: 'out', from: 'c', to: null, v: [0, 0] });
    expect(nextAnim(1, 'a', 'b', KEYS, 2)!.v).toEqual([1, 0]);
    expect(nextAnim(1, 'b', 'c', KEYS, 2)!.v).toEqual([-1, 1]);
    expect(nextAnim(1, 'd', 'b', KEYS, 2)!.v).toEqual([0, -1]);
  });

  it('slides right when either end of a slide is not on the grid', () => {
    expect(nextAnim(1, 'gone', 'b', KEYS, 2)).toEqual({ id: 1, kind: 'slideOut', from: 'gone', to: 'b', v: [1, 0] });
    expect(nextAnim(1, 'a', 'gone', KEYS, 2)!.v).toEqual([1, 0]);
  });

  it('reads a grid of no columns as one column', () => {
    expect(nextAnim(1, 'a', 'b', KEYS, 0)!.v).toEqual([0, 1]);
  });

  it('draws the table an animation leaves on the stage, then the one it goes to', () => {
    const a = (kind: Anim['kind'], from: string | null, to: string | null): Anim => ({ id: 1, kind, from, to, v: [0, 0] });
    expect(stageKeyOf('a', null)).toBe('a');
    expect(stageKeyOf(null, null)).toBeNull();
    expect(stageKeyOf(undefined, null)).toBeNull();
    expect(stageKeyOf(null, a('in', null, 'b'))).toBe('b');
    expect(stageKeyOf('b', a('out', 'b', null))).toBe('b');
    expect(stageKeyOf('a', a('slideOut', 'a', 'b'))).toBe('a');
    expect(stageKeyOf('a', a('slideIn', 'a', 'b'))).toBe('b');
  });

  it('settles where the URL says after every interleaving of inputs and animation ends', () => {
    let seed = 7;
    const rnd = (n: number) => { seed = (seed * 1103515245 + 12345) % 2 ** 31; return seed % n; };
    for (let run = 0; run < 2000; run++) {
      let url: string | null = rnd(2) ? null : KEYS[rnd(4)], shown: string | null | undefined = undefined, anim: Anim | null = null, id = 0;
      const settle = () => {
        if (shown === undefined) shown = targetOf(url, KEYS);
        if (!anim) anim = nextAnim(++id, shown, targetOf(url, KEYS), KEYS, 2);
      };
      const end = () => {
        if (!anim) return;
        if (anim.kind === 'slideOut') anim = { ...anim, kind: 'slideIn' };
        else { shown = anim.to; anim = null; }
      };
      settle();
      for (let k = 0; k < 12; k++) {
        const r = rnd(5);
        if (r === 0) url = KEYS[rnd(4)];
        else if (r === 1) url = null;
        else if (r === 2) url = 'gone';
        else end();
        settle();
        if (shown === null && !anim) expect(stageKeyOf(shown, anim)).toBeNull();
      }
      for (let k = 0; k < 10 && anim; k++) { end(); settle(); }
      expect(anim, `run ${run} still animating`).toBeNull();
      expect(shown, `run ${run} settled on ${shown}, the URL says ${url}`).toBe(targetOf(url, KEYS));
    }
  });
});
