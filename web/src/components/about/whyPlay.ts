import { stepTo, stopOf, type Beat, type WhyHand } from '@/lib/whyReplay';

export type WhyBeats = readonly (readonly Beat[])[];
export type WhyPlay = { hand: number; beat: number; playing: boolean; auto: boolean };
export type WhyEvent = { kind: 'elapsed' } | { kind: 'pick'; hand: number } | { kind: 'step'; by: 1 | -1 } | { kind: 'toggle' } | { kind: 'replay' } | { kind: 'seek'; beat: number };

export const whyStart = (reduce: boolean, beats: WhyBeats): WhyPlay =>
  ({ hand: 0, beat: reduce && beats[0] ? stopOf(beats[0]) : 0, playing: !reduce, auto: !reduce });

export function whyAfter(s: WhyPlay, e: WhyEvent, beats: WhyBeats, reduce: boolean): WhyPlay {
  const n = beats.length;
  if (!n) return s;
  const at = (hand: number) => ((hand % n) + n) % n;
  const from = (hand: number): WhyPlay => (reduce
    ? { hand: at(hand), beat: stopOf(beats[at(hand)]), playing: false, auto: false }
    : { hand: at(hand), beat: 0, playing: true, auto: false });
  const own = beats[s.hand], stop = stopOf(own), last = own.length - 1;
  switch (e.kind) {
    case 'elapsed': {
      if (reduce || !s.playing) return s;
      if (s.beat < last) {
        const beat = s.beat + 1;
        return { ...s, beat, playing: s.auto || beat !== stop };
      }
      return s.auto ? { ...s, hand: at(s.hand + 1), beat: 0 } : { ...s, playing: false };
    }
    case 'pick':
      return from(e.hand);
    case 'step': {
      const beat = stepTo(own, s.beat, e.by);
      return beat === null ? s : { ...s, beat, playing: false, auto: false };
    }
    case 'toggle':
      if (reduce) return s;
      if (!s.playing && s.beat === last) return { ...s, beat: 0, playing: true, auto: false };
      return { ...s, playing: !s.playing, auto: false };
    case 'replay':
      return reduce ? s : { ...s, beat: 0, playing: true, auto: false };
    case 'seek': {
      const beat = Math.max(0, Math.min(last, Math.round(e.beat)));
      return { ...s, beat, playing: !reduce && s.playing && beat !== stop, auto: false };
    }
  }
}

export const whyJump = (from: WhyPlay, to: WhyPlay, e?: WhyEvent) => to.hand !== from.hand || to.beat < from.beat || to.beat > from.beat + 1 || (e?.kind === 'step' && to.beat !== from.beat);

export const whyLoads = (from: WhyPlay, to: WhyPlay, e: WhyEvent) => to.beat === 0 && to.playing
  && (to.hand !== from.hand || e.kind === 'pick' || e.kind === 'replay' || (e.kind === 'toggle' && from.beat !== 0));

export type WhyTick = { n: number; beat: number; at: number; featured: boolean; player: string; street: string };
export const beatAt = (beat: number, beats: readonly Beat[]) => (beats.length > 1 ? Math.max(0, Math.min(1, beat / (beats.length - 1))) : 0);

export function whyTicks(h: WhyHand, beats: readonly Beat[]): WhyTick[] {
  const stop = stopOf(beats);
  return h.decisions.flatMap(d => {
    const featured = d === h.featured;
    const beat = featured ? stop : beats.findIndex(b => b.kind === 'act' && b.upto === d.applied + 1);
    return beat < 0 ? [] : [{ n: d.turn, beat, at: beatAt(beat, beats), featured, player: d.playerName, street: d.street }];
  });
}

export function tickAt(ticks: readonly WhyTick[], beat: number): number {
  let at = -1;
  ticks.forEach((t, i) => { if (t.beat <= beat) at = i; });
  return at;
}

export function scrubKey(key: string, ticks: readonly WhyTick[]): WhyEvent | null {
  if (!ticks.length) return null;
  if (key === 'ArrowRight' || key === 'ArrowUp') return { kind: 'step', by: 1 };
  if (key === 'ArrowLeft' || key === 'ArrowDown') return { kind: 'step', by: -1 };
  if (key === 'Home') return { kind: 'seek', beat: ticks[0].beat };
  if (key === 'End') return { kind: 'seek', beat: ticks.at(-1)!.beat };
  return null;
}

export type WhyShown = {
  play: WhyPlay;
  next: { play: WhyPlay; by: WhyEvent; lifted: boolean } | null;
  lifting: boolean;
  round: number;
  arrived: number;
};
export type WhyChange = WhyEvent | { kind: 'landed'; round: number } | { kind: 'cleared' };

export const whyFirst = (beats: WhyBeats, reduce: boolean): WhyShown => ({ play: whyStart(reduce, beats), next: null, lifting: !reduce, round: 0, arrived: 0 });

export function whyShownAfter(s: WhyShown, e: WhyChange, beats: WhyBeats, reduce: boolean): WhyShown {
  if (e.kind === 'landed') return s.lifting && e.round === s.round ? { ...s, lifting: false } : s;
  if (e.kind === 'cleared') {
    if (!s.next) return s;
    const { play, by } = s.next, round = s.round + 1;
    return { play, next: null, lifting: whyLoads(s.play, play, by), round, arrived: round };
  }
  const from = s.next?.play ?? s.play, play = whyAfter(from, e, beats, reduce);
  if (play === from) return s;
  if (s.next || (!reduce && e.kind === 'pick')) return { ...s, next: { play, by: e, lifted: s.next?.lifted ?? s.lifting } };
  const loads = !reduce && whyLoads(s.play, play, e), stays = play.hand === s.play.hand && play.beat === s.play.beat;
  return { ...s, play, round: s.round + (loads || whyJump(s.play, play, e) ? 1 : 0), lifting: loads || (stays && s.lifting) };
}
