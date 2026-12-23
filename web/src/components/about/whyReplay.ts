import type { MovePayload, StreamFrame, TablePayload, TurnPayload } from '@/lib/contract';
import { formatAmount, stakesText } from '@/lib/format';
import { CARD_FLIGHT, DEAL_STAGGER } from '@/components/table/flights';
import type { DisplayState } from '@/lib/stream';
import { SEATS } from '@/lib/tables';
import { SAY } from '@/lib/actions';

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
export const WHY_SWITCH_MS = { back: 200, out: 200, in: 250 } as const;

export function quoteFeatured(display: DisplayState | null, featured: WhyDecision | null): DisplayState | null {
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

export const actionBeats = (beats: readonly Beat[]) => beats.flatMap((b, i) => (b.kind === 'stop' || (b.kind === 'act' && beats[i - 1]?.kind !== 'stop') ? [i] : []));

export function stepTo(beats: readonly Beat[], beat: number, by: 1 | -1): number | null {
  const acts = actionBeats(beats);
  const to = by > 0 ? acts.find(b => b > beat) : acts.filter(b => b < beat).at(-1);
  return to ?? null;
}

export function pillLabel({ action, amount }: Pick<MovePayload, 'action' | 'amount'>, bb: number | null): string {
  const say = SAY[action] ?? action;
  return amount && action !== 'FOLD' && action !== 'CHECK' ? `${say} ${formatAmount(amount, bb)}` : say;
}

export function resultLine({ net, bigBlind }: Pick<WhyHand, 'net' | 'bigBlind'>): string {
  if (net === 0) return 'Broke even';
  return `${net < 0 ? 'Lost' : 'Won'} ${formatAmount(Math.abs(net), bigBlind)}`;
}

const DAY = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'America/New_York' });
export function sourceLine(h: WhyHand): string {
  const deep = `${(h.startingStack / h.bigBlind).toLocaleString('en-US', { maximumFractionDigits: 1 })} BB`;
  return [DAY.format(new Date(h.startedAt)), stakesText(h.smallBlind, h.bigBlind), deep].join(' · ');
}

export const whyFrames = (h: WhyHand, beat: Beat | undefined): StreamFrame[] => h.rows.slice(0, beat?.upto ?? 0).map(row => ({ now: 0, tables: { [h.table]: row } }));
