import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { applyMessage, type Tables } from './stream';
import type { LLMActionPayload } from './contract';
import {
  WHY_MS, actionBeats, slideOf, panelState, featuredOf, moveLabel, pillLabel, resultLine, scrubKey, stepTo, stopOf, tickAt, whyAfter, whyBeats, whyFrames, whyJump, whyLoads, whyPicks, whyStart, whyTicks,
  type WhyHand, type WhyEvent, type WhyIndexEntry, type WhyPlay,
} from './whyReplay';

const PUBLIC = new URL('../../public/why/', import.meta.url).pathname;
const read = <T>(f: string) => JSON.parse(readFileSync(PUBLIC + f, 'utf8')) as T;
const INDEX = read<WhyIndexEntry[]>('index.json');
const PICKED = INDEX.filter(e => e.file);
const HANDS = PICKED.map(e => read<WhyHand>(e.file!));
const BEATS = HANDS.map(whyBeats);

describe('the Why hands', () => {
  it('give each picked model one featured decision, the one its index entry names, and each chip the hand of its model', () => {
    HANDS.forEach((h, i) => {
      const d = featuredOf(h);
      expect([h.handNumber, d.n, d.player]).toEqual([PICKED[i].hand, PICKED[i].n, PICKED[i].player]);
      expect(h.decisions.filter(x => x.featured)).toHaveLength(1);
    });
    const picks = whyPicks(INDEX);
    expect(picks.map(p => [p.player, p.hand === null])).toEqual(INDEX.map(e => [e.player, !e.file]));
    for (const p of picks) if (p.hand !== null) expect(featuredOf(HANDS[p.hand]).player, p.player).toBe(p.player);
  });
});

describe('the replay timing', () => {
  it('stops on the featured decision when the model answers, before the table applies it', () => {
    HANDS.forEach((h, i) => {
      const beats = BEATS[i], stop = stopOf(beats), d = featuredOf(h);
      expect(stop).toBeGreaterThan(0);
      expect(beats.filter(b => b.kind === 'stop')).toHaveLength(1);
      expect(beats[stop]).toEqual({ upto: d.acted + 1, ms: 5000, kind: 'stop' });
      expect(beats[stop - 1]).toEqual({ upto: d.thinking + 1, ms: WHY_MS.think, kind: 'think' });
      expect(beats[stop + 1]).toEqual({ upto: d.applied + 1, ms: WHY_MS.after, kind: 'act' });
      const shown = whyFrames(h, beats[stop]);
      const acted = shown.at(-1)!;
      expect(acted.type).toBe('llm_action');
      expect((acted.payload as LLMActionPayload).playerIdx).toBe(d.seat);
      expect((acted.payload as LLMActionPayload).reason).toBe(d.reason);
      const tables = shown.reduce<Tables>((t, m) => applyMessage(t, m, 0), {});
      const view = tables[h.table];
      expect(view.display).toMatchObject({ phase: 'reasoning', playerIdx: d.seat, reason: d.reason, action: d.asCall ? d.recorded.type : d.action });
      expect(view.gameState!.currentPlayerIdx).toBe(d.seat);
      expect(view.gameState!.players[d.seat].stack).toBe(d.stackBefore);
      expect(view.gameState!.players[d.seat].holeCards).toEqual(d.holeCards);
      const after = whyFrames(h, beats[stop + 1]).reduce<Tables>((t, m) => applyMessage(t, m, 0), {})[h.table];
      expect(after.display!.phase).toBe('revealed');
    });
  });

  it('plays every frame once and in order', () => {
    HANDS.forEach((h, i) => {
      const ups = BEATS[i].map(b => b.upto);
      for (let j = 1; j < ups.length; j++) expect(ups[j]).toBeGreaterThanOrEqual(ups[j - 1]);
      const steps = new Set<number>();
      for (let j = 1; j < ups.length; j++) for (let f = ups[j - 1]; f < ups[j]; f++) steps.add(f);
      expect(steps.size + 2).toBe(h.frames.length);
    });
  });
});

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

describe('the lines beside the table', () => {
  it('shows the recorded all-in on the seat once the move is applied, with the chips the engine moved', () => {
    const h = HANDS[4], d = featuredOf(h), beats = BEATS[4], stop = stopOf(beats);
    const at = whyFrames(h, beats[stop]).reduce<Tables>((t, m) => applyMessage(t, m, 0), {})[h.table];
    expect(at.display).toMatchObject({ phase: 'reasoning', action: 'ALL_IN', amount: 0 });
    const after = whyFrames(h, beats[stop + 1]).reduce<Tables>((t, m) => applyMessage(t, m, 0), {})[h.table];
    const p = after.gameState!.players[d.seat];
    expect(p.lastAction).toBe('ALL-IN');
    expect(p.lastAmount ?? 0).toBe(0);
    expect(p.acted).toBe(true);
    expect(p.stack).toBe(d.stackBefore - d.amount);
    expect(p.status).toBe('active');
  });

  it('labels the move pill with what the record says the model did', () => {
    const mistral = featuredOf(HANDS[4]);
    expect(mistral.recorded.type).toBe('ALL_IN');
    expect(pillLabel(mistral, 10)).toBe('All-in');
    expect(pillLabel(mistral, null)).toBe('All-in');
    expect(pillLabel(featuredOf(HANDS[1]), 10)).toBe('Call 36 BB');
    expect(pillLabel(featuredOf(HANDS[0]), 10)).toBe('Raise 3 BB');
    expect(moveLabel({ type: 'FOLD' }, 10)).toBe('Fold');
    expect(moveLabel({ type: 'CHECK' }, 10)).toBe('Check');
    expect(moveLabel({ type: 'BET', amount: 30 }, 10)).toBe('Bet 3 BB');
  });

  it('says won, lost or broke even by the net, the loss without its sign', () => {
    const h = HANDS[0], d = featuredOf(h);
    expect(resultLine({ ...h, net: { [d.seat]: 125 } }, d)).toBe('Won 12.5 BB');
    expect(resultLine({ ...h, net: {} }, d)).toBe('Broke even');
    expect(resultLine({ ...h, net: { [d.seat]: -30 } }, d)).toBe('Lost 3 BB');
  });
});

describe('the replay scrubber', () => {
  it('has one tick per decision, in order, the same decisions the arrow steps land on, with the featured decision on the stop', () => {
    HANDS.forEach((h, i) => {
      const ticks = whyTicks(h, BEATS[i]);
      expect(ticks.map(t => t.n)).toEqual(h.decisions.map(d => d.n));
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

describe('the reasoning panel during the replay', () => {
  it('shows the acting model as each decision lands, the featured reason in quotation marks, and a failed reply as the live table shows it, with no reason', () => {
    HANDS.forEach((h, i) => {
      const beats = BEATS[i], d = featuredOf(h);
      for (const x of h.decisions) {
        const b = x.featured ? stopOf(beats) : beats.findIndex(y => y.kind === 'act' && y.upto === x.applied + 1);
        const shown = whyFrames(h, beats[b]).reduce<Tables>((t, m) => applyMessage(t, m, 0), {})[h.table].display;
        const p = panelState(shown, d)!;
        expect(p.playerName).toBe(x.player);
        expect(p.reason).toBe(x.featured ? `\u201c${x.reason}\u201d` : x.reason);
      }
    });
    const h = HANDS.find(x => x.decisions.some(d => d.status !== 'ok'))!, i = HANDS.indexOf(h);
    const x = h.decisions.find(d => d.status !== 'ok')!;
    const b = BEATS[i].findIndex(y => y.kind === 'act' && y.upto === x.applied + 1);
    const shown = whyFrames(h, BEATS[i][b]).reduce<Tables>((t, m) => applyMessage(t, m, 0), {})[h.table].display;
    expect(panelState(shown, featuredOf(h))).toEqual(shown);
    expect(shown).toMatchObject({ playerName: x.player, reason: '', status: x.status });
  });
});

describe('the table slide between How and Why', () => {
  it('slides between How and Why only when How shows a table, and never with reduced motion or to Next', () => {
    expect(slideOf('how', 'why', true, false, 1)).toEqual({ to: 'why', n: 1 });
    expect(slideOf('how', 'why', false, false, 1)).toBeNull();
    expect(slideOf('why', 'how', true, false, 2)).toEqual({ to: 'how', n: 2 });
    expect(slideOf('why', 'how', false, false, 3)).toBeNull();
    expect(slideOf('how', 'why', true, true, 4)).toBeNull();
    expect(slideOf('why', 'how', true, true, 5)).toBeNull();
    for (const [a, b] of [['how', 'next'], ['why', 'next'], ['next', 'why'], ['next', 'how'], ['why', 'why']] as const) expect(slideOf(a, b, true, false, 6)).toBeNull();
  });
});
