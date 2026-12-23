import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { actionBeats, stepTo, stopOf, whyBeats, whyHands, type WhyExamples } from '@/lib/whyReplay';
import {
  scrubKey, tickAt, whyAfter, whyFirst, whyJump, whyLoads, whyShownAfter, whyStart, whyTicks,
  type WhyChange, type WhyEvent, type WhyPlay, type WhyShown,
} from './whyPlay';

const HANDS = whyHands(JSON.parse(readFileSync(new URL('../../../public/why-hands.json', import.meta.url), 'utf8')) as WhyExamples);
const BEATS = HANDS.map(whyBeats);
const run = (s: WhyPlay, n: number, reduce = false) => {
  for (let i = 0; i < n; i++) s = whyAfter(s, { kind: 'elapsed' }, BEATS, reduce);
  return s;
};


describe('the replay controls', () => {
  it('auto-plays through the stop, the result and on to the next hand, then loops', () => {
    let s = whyStart(false, BEATS);
    expect(s).toEqual({ hand: 0, beat: 0, playing: true, auto: true });
    const stop = stopOf(BEATS[0]);
    s = run(s, stop);
    expect(s).toEqual({ hand: 0, beat: stop, playing: true, auto: true });
    s = run(s, BEATS[0].length - stop);
    expect(s).toEqual({ hand: 1, beat: 0, playing: true, auto: true });
    for (let h = 1; h < BEATS.length; h++) s = run(s, BEATS[h].length);
    expect(s.hand).toBe(0);
  });

  it('stops auto-advance for good once a control is used, waits at the stop for Play, stays on the hand at its end, and pauses, plays and replays the hand', () => {
    let s = whyAfter(whyStart(false, BEATS), { kind: 'pick', hand: 2 }, BEATS, false);
    expect(s).toEqual({ hand: 2, beat: 0, playing: true, auto: false });
    const stop = stopOf(BEATS[2]);
    s = run(s, stop + 5);
    expect(s).toEqual({ hand: 2, beat: stop, playing: false, auto: false });
    s = whyAfter(s, { kind: 'toggle' }, BEATS, false);
    expect(s).toEqual({ hand: 2, beat: stop, playing: true, auto: false });
    s = run(s, 1);
    expect(s).toEqual({ hand: 2, beat: stop + 1, playing: true, auto: false });
    s = run(s, 100);
    expect(s).toEqual({ hand: 2, beat: BEATS[2].length - 1, playing: false, auto: false });
    expect(whyAfter(s, { kind: 'toggle' }, BEATS, false), 'Play at the end starts the hand again').toEqual({ hand: 2, beat: 0, playing: true, auto: false });
    let p = whyAfter(run(whyStart(false, BEATS), 3), { kind: 'toggle' }, BEATS, false);
    expect(p).toEqual({ hand: 0, beat: 3, playing: false, auto: false });
    expect(run(p, 4)).toEqual(p);
    p = whyAfter(p, { kind: 'toggle' }, BEATS, false);
    expect(p.playing).toBe(true);
    expect(whyAfter(p, { kind: 'replay' }, BEATS, false)).toEqual({ hand: 0, beat: 0, playing: true, auto: false });
  });

  it('steps one action back or on inside the hand, pausing, and never to another hand', () => {
    BEATS.forEach((beats, hand) => {
      const acts = actionBeats(beats);
      let s: WhyPlay = { hand, beat: 0, playing: true, auto: true };
      for (const a of acts) {
        s = whyAfter(s, { kind: 'step', by: 1 }, BEATS, false);
        expect(s).toEqual({ hand, beat: a, playing: false, auto: false });
      }
      expect(whyAfter(s, { kind: 'step', by: 1 }, BEATS, false), 'nothing after the last action').toBe(s);
      for (const a of [...acts].reverse().slice(1)) {
        s = whyAfter({ ...s, playing: true }, { kind: 'step', by: -1 }, BEATS, false);
        expect(s).toEqual({ hand, beat: a, playing: false, auto: false });
      }
      expect(whyAfter(s, { kind: 'step', by: -1 }, BEATS, false), 'nothing before the first action').toBe(s);
      const end: WhyPlay = { hand, beat: beats.length - 1, playing: false, auto: false };
      expect(whyAfter(end, { kind: 'step', by: 1 }, BEATS, false)).toBe(end);
      expect(whyAfter(end, { kind: 'step', by: -1 }, BEATS, false)).toEqual({ ...end, beat: acts.at(-1) });
    });
  });

  it('with reduced motion shows the featured moment as a still and only a chip changes the hand', () => {
    const s = whyStart(true, BEATS);
    expect(s).toEqual({ hand: 0, beat: stopOf(BEATS[0]), playing: false, auto: false });
    expect(run(s, 10, true)).toEqual(s);
    expect(whyAfter(s, { kind: 'toggle' }, BEATS, true)).toEqual(s);
    expect(whyAfter(s, { kind: 'replay' }, BEATS, true)).toEqual(s);
    const acts = actionBeats(BEATS[0]), at = acts.indexOf(stopOf(BEATS[0]));
    expect(whyAfter(s, { kind: 'step', by: 1 }, BEATS, true)).toEqual({ hand: 0, beat: acts[at + 1], playing: false, auto: false });
    expect(whyAfter(s, { kind: 'step', by: -1 }, BEATS, true)).toEqual({ hand: 0, beat: acts[at - 1], playing: false, auto: false });
    expect(whyAfter(s, { kind: 'pick', hand: 2 }, BEATS, true)).toEqual({ hand: 2, beat: stopOf(BEATS[2]), playing: false, auto: false });
    expect(whyAfter(s, { kind: 'step', by: 1 }, [], true)).toBe(s);
  });
});

describe('the replay scrubber', () => {
  it('has one tick per decision, in order, the same decisions the arrow steps land on, with the featured decision on the stop', () => {
    HANDS.forEach((h, i) => {
      const ticks = whyTicks(h, BEATS[i]);
      expect(ticks.map(t => t.n)).toEqual(h.decisions.map(d => d.turn));
      expect(actionBeats(BEATS[i]), 'the arrow steps land on the ticks').toEqual(ticks.map(t => t.beat));
      expect(ticks.filter(t => t.featured)).toHaveLength(1);
      expect(ticks.find(t => t.featured)!.beat).toBe(stopOf(BEATS[i]));
      for (let k = 1; k < ticks.length; k++) expect(ticks[k].beat).toBeGreaterThan(ticks[k - 1].beat);
      for (const t of ticks) {
        expect(t.at).toBeGreaterThan(0);
        expect(t.at).toBeLessThan(1);
        expect(t.at).toBeCloseTo(t.beat / (BEATS[i].length - 1));
      }
    });
  });

  it('jumps to a decision, keeps playing unless it lands on the stop, and stays still with reduced motion', () => {
    const s = whyStart(false, BEATS), stop = stopOf(BEATS[0]);
    expect(whyAfter(s, { kind: 'seek', beat: stop + 2 }, BEATS, false)).toEqual({ hand: 0, beat: stop + 2, playing: true, auto: false });
    expect(whyAfter(s, { kind: 'seek', beat: stop }, BEATS, false)).toEqual({ hand: 0, beat: stop, playing: false, auto: false });
    expect(whyAfter({ ...s, playing: false }, { kind: 'seek', beat: stop + 2 }, BEATS, false).playing).toBe(false);
    expect(whyAfter(s, { kind: 'seek', beat: 9999 }, BEATS, false).beat).toBe(BEATS[0].length - 1);
    expect(whyAfter(s, { kind: 'seek', beat: -3 }, BEATS, false).beat).toBe(0);
    expect(whyAfter(whyStart(true, BEATS), { kind: 'seek', beat: 4 }, BEATS, true)).toEqual({ hand: 0, beat: 4, playing: false, auto: false });
  });

  it('steps one action with the arrow keys, like the arrow buttons, and jumps to the ends with Home and End', () => {
    const ticks = whyTicks(HANDS[0], BEATS[0]);
    expect(tickAt(ticks, 0)).toBe(-1);
    expect(tickAt(ticks, ticks[2].beat)).toBe(2);
    expect(scrubKey('ArrowRight', ticks)).toEqual({ kind: 'step', by: 1 });
    expect(scrubKey('ArrowUp', ticks)).toEqual({ kind: 'step', by: 1 });
    expect(scrubKey('ArrowLeft', ticks)).toEqual({ kind: 'step', by: -1 });
    expect(scrubKey('ArrowDown', ticks)).toEqual({ kind: 'step', by: -1 });
    expect(scrubKey('Home', ticks)).toEqual({ kind: 'seek', beat: ticks[0].beat });
    expect(scrubKey('End', ticks)).toEqual({ kind: 'seek', beat: ticks.at(-1)!.beat });
    expect(scrubKey('a', ticks)).toBeNull();
    expect(scrubKey('ArrowRight', [])).toBeNull();
    const s: WhyPlay = { hand: 0, beat: ticks[2].beat, playing: true, auto: false };
    expect(whyAfter(s, scrubKey('ArrowRight', ticks)!, BEATS, false)).toEqual({ ...s, beat: ticks[3].beat, playing: false });
    expect(whyAfter(s, scrubKey('ArrowLeft', ticks)!, BEATS, false)).toEqual({ ...s, beat: ticks[1].beat, playing: false });
  });
});

describe('a jump in the replay', () => {
  const at = (hand: number, beat: number): WhyPlay => ({ hand, beat, playing: true, auto: false });

  it('happens on a tick, a chip, Replay and every action step, even one beat on, and not when the replay plays on or Play resumes at the stop', () => {
    const beats = BEATS[1], stop = stopOf(beats), s = at(1, 2);
    const ticks = whyTicks(HANDS[1], beats);
    const jumps = (from: WhyPlay, e: WhyEvent) => whyJump(from, whyAfter(from, e, BEATS, false), e);
    expect(jumps(s, { kind: 'seek', beat: ticks.at(-1)!.beat })).toBe(true);
    expect(jumps(s, { kind: 'pick', hand: 3 })).toBe(true);
    expect(jumps(s, { kind: 'replay' })).toBe(true);
    expect(jumps(s, { kind: 'step', by: 1 })).toBe(true);
    expect(jumps(s, { kind: 'step', by: -1 })).toBe(true);
    for (const a of actionBeats(beats).slice(0, -1)) {
      const one = { ...at(1, a), beat: stepTo(beats, a, 1)! - 1 };
      expect(jumps(one, { kind: 'step', by: 1 }), `one beat on from ${one.beat}`).toBe(true);
    }
    expect(jumps(s, { kind: 'elapsed' })).toBe(false);
    const held = { ...at(1, stop), playing: false };
    expect(jumps(held, { kind: 'toggle' })).toBe(false);
    const last = { ...at(1, actionBeats(beats).at(-1)!), playing: false };
    expect(jumps(last, { kind: 'step', by: 1 }), 'no step past the last action').toBe(false);
  });
});

describe('a hand load, which plays the seat lift once', () => {
  const at = (hand: number, beat: number, playing = true): WhyPlay => ({ hand, beat, playing, auto: false });
  const loads = (s: WhyPlay, e: WhyEvent) => whyLoads(s, whyAfter(s, e, BEATS, false), e);

  it('happens on a chip, the same chip and Replay from any beat, playing on into the next hand and Play on a finished hand, never on a jump, a step, a pause, a resume or with reduced motion', () => {
    for (const beat of [0, 1, 2, 9]) {
      const s = at(1, beat);
      expect(loads(s, { kind: 'pick', hand: 3 }), `chip at beat ${beat}`).toBe(true);
      expect(loads(s, { kind: 'pick', hand: 1 }), `same chip at beat ${beat}`).toBe(true);
      expect(loads(s, { kind: 'replay' }), `replay at beat ${beat}`).toBe(true);
    }
    const last = BEATS[1].length - 1;
    expect(loads({ ...at(1, last), auto: true }, { kind: 'elapsed' })).toBe(true);
    expect(loads(at(1, last, false), { kind: 'toggle' })).toBe(true);
    const beats = BEATS[1], stop = stopOf(beats), ticks = whyTicks(HANDS[1], beats);
    for (const beat of [0, 1, 5, stop, beats.length - 2]) {
      const s = at(1, beat);
      for (const t of ticks) expect(loads(s, { kind: 'seek', beat: t.beat }), `tick ${t.n} from beat ${beat}`).toBe(false);
      expect(loads(s, { kind: 'seek', beat: 0 }), `seek to the start from beat ${beat}`).toBe(false);
      expect(loads(s, { kind: 'elapsed' }), `step from beat ${beat}`).toBe(false);
      expect(loads(s, { kind: 'step', by: 1 }), `next action from beat ${beat}`).toBe(false);
      expect(loads(s, { kind: 'step', by: -1 }), `previous action from beat ${beat}`).toBe(false);
      expect(loads(s, { kind: 'toggle' }), `pause at beat ${beat}`).toBe(false);
      expect(loads(at(1, beat, false), { kind: 'toggle' }), `resume at beat ${beat}`).toBe(false);
    }
    expect(ticks.every(t => t.beat > 0)).toBe(true);
    const s = at(1, 4);
    for (const e of [{ kind: 'pick', hand: 2 }, { kind: 'step', by: 1 }, { kind: 'step', by: -1 }, { kind: 'replay' }] as WhyEvent[]) {
      expect(whyLoads(s, whyAfter(s, e, BEATS, true), e), `reduced motion ${e.kind}`).toBe(false);
    }
  });
});

describe('what Why poker shows', () => {
  const after = (s: WhyShown, reduce: boolean, ...es: WhyChange[]) => es.reduce((x, e) => whyShownAfter(x, e, BEATS, reduce), s);
  const first = whyFirst(BEATS, false), landed = (s: WhyShown) => after(s, false, { kind: 'landed', round: s.round });
  const running = landed(first), last = BEATS.length - 1;
  const pick = (hand: number): WhyChange => ({ kind: 'pick', hand });

  it('starts on the first hand with the seat lifted, and plays on once that lift has landed', () => {
    expect(first).toEqual({ play: whyStart(false, BEATS), next: null, lifting: true, round: 0, arrived: 0 });
    expect(running).toEqual({ ...first, lifting: false });
    expect(landed(running)).toBe(running);
    expect(after(first, false, { kind: 'landed', round: 7 }), 'the landing of an earlier lift').toBe(first);
    expect(after(running, false, { kind: 'elapsed' })).toEqual({ ...running, play: { ...running.play, beat: 1 } });
  });

  it('keeps the old hand on the table after a chip until it has faded, then shows the new one from its start, lifted', () => {
    const leaving = after(running, false, pick(2)), chosen = { hand: 2, beat: 0, playing: true, auto: false };
    expect(leaving).toEqual({ ...running, next: { play: chosen, by: pick(2), lifted: false } });
    expect(after(leaving, false, { kind: 'cleared' })).toEqual({ play: chosen, next: null, lifting: true, round: 1, arrived: 1 });
    expect(after(running, false, { kind: 'cleared' }), 'nothing is on its way').toBe(running);
  });

  it('takes a chip in the middle of a lift, and a second click while the first hand is on its way', () => {
    const leaving = after(first, false, pick(2));
    expect(leaving).toMatchObject({ play: first.play, lifting: true, next: { lifted: true, play: { hand: 2 } } });
    const again = after(landed(leaving), false, pick(4));
    expect(again).toMatchObject({ play: first.play, lifting: false, next: { lifted: true, play: { hand: 4 } } });
    expect(after(again, false, { kind: 'cleared' })).toMatchObject({ play: { hand: 4, beat: 0 }, lifting: true, round: 1, arrived: 1 });
  });

  it('applies a control used while a hand is on its way to that hand, which then comes in without a lift', () => {
    const paused = after(running, false, pick(2), { kind: 'toggle' });
    expect(paused.next?.play).toEqual({ hand: 2, beat: 0, playing: false, auto: false });
    expect(after(paused, false, { kind: 'cleared' })).toMatchObject({ play: { hand: 2, playing: false }, lifting: false, arrived: 1 });
  });

  it('plays on into the next hand at the end of a hand, and from the last hand into the first, each lifted without a fade', () => {
    for (const [hand, to] of [[0, 1], [last, 0]]) {
      const end: WhyShown = { ...running, play: { hand, beat: BEATS[hand].length - 1, playing: true, auto: true } };
      expect(after(end, false, { kind: 'elapsed' })).toEqual({ play: { hand: to, beat: 0, playing: true, auto: true }, next: null, lifting: true, round: 1, arrived: 0 });
    }
    const chosen: WhyShown = { ...running, play: { hand: 1, beat: BEATS[1].length - 1, playing: true, auto: false } };
    expect(after(chosen, false, { kind: 'elapsed' }), 'a chosen hand stays at its end').toMatchObject({ play: { hand: 1, playing: false }, lifting: false, round: 0 });
  });

  it('draws the table anew on a jump, ends the lift with it, and keeps the lift on a pause', () => {
    expect(after(first, false, { kind: 'step', by: 1 })).toMatchObject({ lifting: false, round: 1, arrived: 0 });
    expect(after(running, false, { kind: 'replay' })).toMatchObject({ lifting: true, round: 1 });
    expect(after(first, false, { kind: 'toggle' })).toEqual({ ...first, play: { ...first.play, playing: false, auto: false } });
  });

  it('with reduced motion changes the hand at once, never lifts, and stands on the featured move', () => {
    const still = whyFirst(BEATS, true);
    expect(still).toMatchObject({ play: { hand: 0, beat: stopOf(BEATS[0]), playing: false }, lifting: false });
    expect(after(still, true, pick(3))).toEqual({ play: { hand: 3, beat: stopOf(BEATS[3]), playing: false, auto: false }, next: null, lifting: false, round: 1, arrived: 0 });
    expect(after(still, true, { kind: 'elapsed' })).toBe(still);
  });
});
