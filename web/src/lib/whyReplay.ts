import type { MovePayload, StreamFrame, TablePayload, TurnPayload } from './contract';
import { stakesText, unitText } from './format';
import { CARD_FLIGHT, DEAL_STAGGER } from './tableMotion';
import type { DisplayState } from './stream';
import { SEATS } from './constants';
import { SAY } from './actions';
import type { View } from './aboutViews';

export type WhyDecision = Pick<TurnPayload, 'turn' | 'playerIdx' | 'playerName'> & MovePayload & { street: string; thinking: number; acted: number; applied: number };

export type WhyHand = {
  rows: TablePayload[];
  startingStack: number;
  table: string;
  handNumber: number;
  startedAt: string;
  smallBlind: number;
  bigBlind: number;
  decisions: WhyDecision[];
  featured: WhyDecision;
  net: number;
};

export type WhyExample = { player: string; hand: string; n: number } | { player: string; hand?: undefined };
export type WhyExamples = { picks: WhyExample[]; hands: Record<string, TablePayload[]> };
export type WhyPick = { player: string; hand: number | null };

export const whyPicks = (picks: readonly WhyExample[]): WhyPick[] => {
  let at = 0;
  return picks.map(e => ({ player: e.player, hand: e.hand ? at++ : null }));
};

export function whyHand(rows: TablePayload[], n: number): WhyHand {
  const decisions: WhyDecision[] = [];
  let thinking = -1, said: Omit<WhyDecision, 'applied'> | undefined;
  for (const [i, { turn, state }] of rows.entries()) {
    if (!turn) continue;
    if (!turn.move) thinking = i;
    else if (!turn.applied) said = { turn: turn.turn, playerIdx: turn.playerIdx, playerName: turn.playerName, ...turn.move, street: state.street, thinking, acted: i };
    else if (said) {
      decisions.push({ ...said, applied: i });
      said = undefined;
    }
  }
  const first = rows[0]?.state, featured = decisions.find(d => d.turn === n);
  const net = featured && rows.at(-1)!.state.players[featured.playerIdx].handNet;
  if (!featured || typeof net !== 'number') throw new Error(`hand ${first?.handNumber} has no finished decision ${n}`);
  return {
    rows, startingStack: rows[0].startingStack, table: `why-${first.handNumber}`, handNumber: first.handNumber, startedAt: first.gameStartTime,
    smallBlind: first.stakes.smallBlind, bigBlind: first.stakes.bigBlind, decisions, featured, net,
  };
}

export const whyHands = ({ picks, hands }: WhyExamples): WhyHand[] => picks.flatMap(e => (e.hand ? [whyHand(hands[e.hand], e.n)] : []));

export const WHY_MS = {
  shown: 500,
  out: 800,
  big: 1600,
  back: 800,
  deal: Math.round(((2 * SEATS - 1) * DEAL_STAGGER + CARD_FLIGHT) * 1000),
  act: 3000,
  after: 3000,
  street: 3000,
  think: 3000,
  hold: 5000,
  result: 2000,
} as const;
export const liftMs = () => WHY_MS.out + WHY_MS.big + WHY_MS.back;
export const WHY_SWITCH_MS = { back: 200, out: 200, in: 250 } as const;

export type Box = { x: number; y: number; w: number; h: number };
export type Lift = { dx: number; dy: number; scale: number };
export const LIFT_FILL = { w: 0.6, h: 0.8 } as const;

export function liftOf(seat: Box, table: Box, felt: Box = table): Lift {
  const scale = Math.max(1, Math.min((table.w * LIFT_FILL.w) / seat.w, (table.h * LIFT_FILL.h) / seat.h));
  return { dx: felt.x + felt.w / 2 - (seat.x + seat.w / 2), dy: felt.y + felt.h / 2 - (seat.y + seat.h / 2), scale };
}

export type Zoom = { ox: number; oy: number; scale: number };

function centreAxis(lo: number, size: number, len: number, scale: number): number {
  const centre = lo + size / 2;
  if (scale <= 1 || len <= 0) return len > 0 ? centre / len : 0.5;
  return (scale * centre - len / 2) / (scale - 1) / len;
}

export function zoomOf(seat: Box, table: Box): Zoom {
  const { scale } = liftOf(seat, table);
  return { ox: centreAxis(seat.x - table.x, seat.w, table.w, scale), oy: centreAxis(seat.y - table.y, seat.h, table.h, scale), scale };
}

const pct = (n: number) => `${Math.round(n * 1e5) / 1e3}%`;

export function zoomAt(z: Zoom, s: number): Keyframe {
  const k = 1 - 1 / s;
  return { transformOrigin: `${pct(z.ox)} ${pct(z.oy)}`, scale: String(s), clipPath: `inset(${pct(z.oy * k)} ${pct((1 - z.ox) * k)} ${pct((1 - z.oy) * k)} ${pct(z.ox * k)})` };
}

const easeInOut = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2);
export const ZOOM_STEPS = 16;

export function zoomFrames(z: Zoom, steps = ZOOM_STEPS): Keyframe[] {
  const total = liftMs(), frames: Keyframe[] = [];
  const at = (ms: number, p: number) => frames.push({ ...zoomAt(z, 1 + (z.scale - 1) * p), offset: ms / total, easing: 'linear' });
  for (let k = 0; k <= steps; k++) at((WHY_MS.out * k) / steps, easeInOut(k / steps));
  for (let k = 0; k <= steps; k++) at(WHY_MS.out + WHY_MS.big + (WHY_MS.back * k) / steps, easeInOut(1 - k / steps));
  return frames;
}

export function holdFrames(rest: Keyframe, held: Keyframe): Keyframe[] {
  const total = liftMs();
  return [
    { ...rest, offset: 0, easing: 'ease-in-out' },
    { ...held, offset: WHY_MS.out / total, easing: 'linear' },
    { ...held, offset: (WHY_MS.out + WHY_MS.big) / total, easing: 'ease-in-out' },
    { ...rest, offset: 1 },
  ];
}
export const hiddenFrames = () => holdFrames({ filter: 'opacity(1)' }, { filter: 'opacity(0)' });

export function panelState(display: DisplayState | null, featured: WhyDecision | null): DisplayState | null {
  if (!display || !featured || display.turn !== featured.turn || display.phase === 'thinking' || !display.reason) return display;
  return { ...display, reason: `\u201c${display.reason}\u201d` };
}

export type BeatKind = 'deal' | 'street' | 'act' | 'think' | 'stop' | 'result';
export type Beat = { upto: number; ms: number; kind: BeatKind };

export function whyBeats(h: WhyHand): Beat[] {
  const beats: Beat[] = [{ upto: 1, ms: WHY_MS.deal, kind: 'deal' }];
  let i = 1, past = false;
  const streets = (to: number) => {
    for (; i < to; i++) beats.push({ upto: i + 1, ms: WHY_MS.street, kind: 'street' });
  };
  for (const d of h.decisions) {
    streets(d.thinking);
    if (d === h.featured) {
      beats.push({ upto: d.thinking + 1, ms: WHY_MS.think, kind: 'think' });
      beats.push({ upto: d.acted + 1, ms: WHY_MS.hold, kind: 'stop' });
      past = true;
    }
    beats.push({ upto: d.applied + 1, ms: past ? WHY_MS.after : WHY_MS.act, kind: 'act' });
    i = d.applied + 1;
  }
  streets(h.rows.length);
  beats.push({ upto: h.rows.length, ms: WHY_MS.result, kind: 'result' });
  return beats;
}

export const stopOf = (beats: readonly Beat[]) => beats.findIndex(b => b.kind === 'stop');

export type WhyPlay = { hand: number; beat: number; playing: boolean; auto: boolean };
export type WhyEvent = { kind: 'elapsed' } | { kind: 'pick'; hand: number } | { kind: 'step'; by: 1 | -1 } | { kind: 'toggle' } | { kind: 'replay' } | { kind: 'seek'; beat: number };

export const actionBeats = (beats: readonly Beat[]) => beats.flatMap((b, i) => (b.kind === 'stop' || (b.kind === 'act' && beats[i - 1]?.kind !== 'stop') ? [i] : []));

export function stepTo(beats: readonly Beat[], beat: number, by: 1 | -1): number | null {
  const acts = actionBeats(beats);
  const to = by > 0 ? acts.find(b => b > beat) : acts.filter(b => b < beat).at(-1);
  return to ?? null;
}

export const whyStart = (reduce: boolean, beats: readonly (readonly Beat[])[]): WhyPlay =>
  ({ hand: 0, beat: reduce && beats[0] ? stopOf(beats[0]) : 0, playing: !reduce, auto: !reduce });

export function whyAfter(s: WhyPlay, e: WhyEvent, beats: readonly (readonly Beat[])[], reduce: boolean): WhyPlay {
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

export function pillLabel({ action, amount }: Pick<MovePayload, 'action' | 'amount'>, bb: number | null): string {
  const say = SAY[action] ?? action;
  return amount && action !== 'FOLD' && action !== 'CHECK' ? `${say} ${unitText(amount, bb)}` : say;
}

export function resultLine({ net, bigBlind }: Pick<WhyHand, 'net' | 'bigBlind'>): string {
  if (net === 0) return 'Broke even';
  return `${net < 0 ? 'Lost' : 'Won'} ${unitText(Math.abs(net), bigBlind)}`;
}

const DAY = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'America/New_York' });
export function sourceLine(h: WhyHand): string {
  const deep = `${(h.startingStack / h.bigBlind).toLocaleString('en-US', { maximumFractionDigits: 1 })} BB`;
  return [DAY.format(new Date(h.startedAt)), stakesText(h.smallBlind, h.bigBlind), deep].join(' · ');
}

export const whyFrames = (h: WhyHand, beat: Beat | undefined): StreamFrame[] => h.rows.slice(0, beat?.upto ?? 0).map(row => ({ now: 0, tables: { [h.table]: row } }));

export const SLIDE_MS = 500;
export type Slide = { to: 'how' | 'why'; n: number };

export function slideOf(from: View, to: View, howTable: boolean, reduce: boolean, n: number): Slide | null {
  if (reduce || !howTable) return null;
  if ((from === 'how' && to === 'why') || (from === 'why' && to === 'how')) return { to, n };
  return null;
}

export const slideFrames = (dx: number, dy: number): Keyframe[] => [{ translate: `${dx}px ${dy}px` }, { translate: '0px 0px' }];

export type Edges = { l: number; t: number; r: number; b: number };
export const SEAT_BADGE = 48;
export const REPLY_BADGE = 32;
export const BADGE_GAP = 4;
const meets = (a: Edges, b: Edges) => a.l < b.r && a.r > b.l && a.t < b.b && a.b > b.t;

export function badgeSpot(seat: Edges, table: Edges, size: number, blocked: readonly Edges[], soft: readonly Edges[] = [], along?: { x: number; y: number }): { x: number; y: number } | null {
  const sx = (seat.l + seat.r) / 2, sy = (seat.t + seat.b) / 2, tx = (table.l + table.r) / 2, ty = (table.t + table.b) / 2;
  const across = Math.abs(ty - sy) / (table.b - table.t || 1) >= Math.abs(tx - sx) / (table.r - table.l || 1);
  const v = ty >= sy ? 'below' : 'above', h = tx >= sx ? 'right' : 'left';
  const sides = across ? [v, h, h === 'right' ? 'left' : 'right', v === 'below' ? 'above' : 'below'] : [h, v, v === 'below' ? 'above' : 'below', h === 'right' ? 'left' : 'right'];
  const half = size / 2;
  const spots = sides.flatMap(side => {
    if (side === 'below' || side === 'above') {
      const y = side === 'below' ? seat.b + BADGE_GAP : seat.t - BADGE_GAP - size;
      return [along?.x, sx, seat.l + half, seat.r - half].filter((x): x is number => x !== undefined).map(x => ({ x: x - half, y }));
    }
    const x = side === 'right' ? seat.r + BADGE_GAP : seat.l - BADGE_GAP - size;
    return [along?.y, sy, seat.t + half, seat.b - half].filter((y): y is number => y !== undefined).map(y => ({ x, y: y - half }));
  });
  const box = (p: { x: number; y: number }): Edges => ({ l: p.x, t: p.y, r: p.x + size, b: p.y + size });
  const inside = (e: Edges) => e.l >= table.l && e.t >= table.t && e.r <= table.r && e.b <= table.b;
  const free = (p: { x: number; y: number }, also: readonly Edges[]) => { const e = box(p); return inside(e) && ![...blocked, ...also].some(o => meets(e, o)); };
  const at = spots.find(p => free(p, soft)) ?? spots.find(p => free(p, []));
  return at ? { x: Math.round(at.x), y: Math.round(at.y) } : null;
}

export const TABLE_CHROME = { above: 36, below: 12 + 76 } as const;
export const REASONING_H = 100;
export const WHY_GROW = REASONING_H - (TABLE_CHROME.below - 12);

export function sideShift(left: number, right: number, view: number, width: number): number {
  if (width >= right - left) return 0;
  const want = Math.max(left, Math.min((left + view - width) / 2, right - width));
  return want - (left + right - width) / 2;
}
