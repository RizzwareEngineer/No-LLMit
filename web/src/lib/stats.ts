'use client';

import { useState } from 'react';
import { ALL_LLMS } from '@/lib/families';
import type { ModelStatsPayload, StatsPayload, VsStatsPayload } from '@/lib/contract';
import { LOSS, MUTED_RGBA, WIN } from '@/lib/tokens';

export type ModelStats = Omit<ModelStatsPayload, 'aiev_bb100' | 'vs'> & {
  aiev_bb100: number | null;
  vs: Record<string, Omit<VsStatsPayload, 'pots'> & { pots: number | null }>;
};

export type ProfileKey =
  | 'hands' | 'bb100' | 'aiev_bb100' | 'vpip' | 'pfr' | 'three_bet' | 'af' | 'cbet' | 'fold_to_cbet' | 'wtsd' | 'wsd'
  | 'fold_when_check_free' | 'miss_rate';

export type StatsResponse = Omit<StatsPayload, 'models'> & {
  models: ModelStats[];
};

export const MIN_HANDS = 500;
export const MIN_PAIR_HANDS = 100;

export const bb100Of = (net: number, bigBlind: number, hands: number) => (hands > 0 && bigBlind > 0 ? (net / bigBlind / hands) * 100 : null);

export function leaderBy<T extends { hands: number; bb100: number }>(rows: T[]): T | null {
  return rows.filter(r => r.hands >= MIN_HANDS).sort((a, b) => b.bb100 - a.bb100)[0] ?? null;
}

type Figures = Record<string, number | string>;
export function diffValues(prev: Figures, next: Figures) {
  const out = new Map<string, number>();
  for (const k in next) {
    const a = prev[k], b = next[k];
    if (k in prev && b !== a) out.set(k, typeof a === 'number' && typeof b === 'number' ? b - a : NaN);
  }
  return out;
}

export const sameValues = (a: Figures, b: Figures) =>
  Object.keys(a).length === Object.keys(b).length && Object.keys(b).every(k => a[k] === b[k]);

export function useChanges(values: Figures, basis?: string) {
  const [s, setS] = useState({ prev: values, deltas: new Map<string, number>(), seq: 0, basis });
  if (s.basis !== basis) {
    const next = { ...s, prev: values, basis };
    setS(next);
    return next;
  }
  if (!sameValues(s.prev, values)) {
    const deltas = diffValues(s.prev, values);
    const next = deltas.size ? { prev: values, deltas, seq: s.seq + 1, basis } : { ...s, prev: values };
    setS(next);
    return next;
  }
  return s;
}

export function rosterGroups(models: { name: string }[], seated: string[] | undefined) {
  const has = new Set(models.map(m => m.name));
  return {
    noHands: (seated ?? []).filter(name => !has.has(name)),
    unseated: ALL_LLMS.filter(name => !has.has(name) && !seated?.includes(name)),
  };
}

function seatedModels<T extends { name: string }>(models: T[], seated: string[] | undefined) {
  const at = seated ? models.filter(m => seated.includes(m.name)) : [];
  return at.length >= 2 ? at : models;
}

export const noHandsRow = (name: string): ModelStats => ({
  name, model: '', hands: 0, net_chips: 0, bb100: 0, bb100_ci: null, aiev_bb100: null, vpip: null, pfr: null, three_bet: null, af: null, cbet: null, fold_to_cbet: null,
  wtsd: null, wsd: null, fold_when_check_free: null, miss_rate: null, biggest_pot_won: 0, biggest_pot_lost: 0, by_position: {}, cumulative_bb: [], cumulative_aiev_bb: [], vs: {},
});

export function matchupField(models: ModelStats[], seated: string[] | undefined) {
  if (!seated?.length) return models;
  return seated.map(name => models.find(m => m.name === name) ?? noHandsRow(name));
}

export function statsFields(data: StatsResponse | null) {
  const models = data?.models ?? [];
  const seated = data?.seated;
  return { models, seated, field: seatedModels(models, seated), muField: matchupField(models, seated), bigBlind: data?.scope.big_blind ?? 10, hands: data?.scope.hands };
}

export type LiveTable = { key: string; label: string; off?: boolean };
export const ALL_TABLES = '';

export function tableMatchups(data: Pick<StatsResponse, 'models' | 'tables' | 'seated'> | null, key: string): ModelStats[] {
  const models = data?.models ?? [];
  if (key === ALL_TABLES) return models.filter(m => m.hands > 0);
  const byName = new Map(models.map(m => [m.name, m]));
  const played = (data?.tables?.find(t => t.key === key)?.models ?? []).filter(t => t.hands > 0).map(t => ({ ...(byName.get(t.name) ?? noHandsRow(t.name)), hands: t.hands, net_chips: t.net_chips, bb100: t.bb100, vs: t.vs }));
  return matchupField(played, data?.seated);
}

export function bb100Among(m: ModelStats, names: Set<string>, bigBlind: number) {
  let net = 0, hands = 0;
  for (const [n, v] of Object.entries(m.vs)) if (names.has(n) && n !== m.name) { net += v.net_chips; hands += v.hands; }
  return { bb100: bb100Of(net, bigBlind, hands) ?? 0, hands, net };
}

export const NOT_SEATED = 'Not seated yet';
export const NOT_SEATED_HINT = 'Listed for future sessions; no hands played.';

export const modelSlug = (name: string) => name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

export const ciHalf = (m: ModelStats) => (m.bb100_ci ? (m.bb100_ci[1] - m.bb100_ci[0]) / 2 : null);

export const ciTitle = (m: ModelStats) => (m.bb100_ci ? `95% range: ${signed(m.bb100_ci[0], 0)} to ${signed(m.bb100_ci[1], 0)}` : undefined);

export const DASH = '—';

export { grouped, signed, signedBrief } from '@/lib/format';
import { signed } from '@/lib/format';

export const chips = (n: number) => signed(n, 0);

export const plural = (n: number, word: string) => `${n.toLocaleString('en-US')} ${word}${n === 1 ? '' : 's'}`;

export const pct = (n: number | null) => (n === null ? DASH : `${Math.round(n * 100)}%`);

export const netColor = (n: number) =>
  n > 0 ? WIN : n < 0 ? LOSS : MUTED_RGBA;

export const STAT_DEFINITIONS: Record<ProfileKey, string> = {
  hands: 'Hands dealt to this model in the selected range.',
  bb100: 'Big blinds won per 100 hands. Hover a value for its 95% confidence interval.',
  aiev_bb100: 'bb/100 with all-in pots credited at the equity each player had when the money went in, which strips out run-out luck.',
  vpip: 'Voluntarily put money in pot: share of hands where it called or raised preflop (posting blinds does not count).',
  pfr: 'Preflop raise: share of hands where it raised preflop.',
  three_bet: 'Share of chances to re-raise a preflop raise where it did.',
  af: 'Aggression factor: bets and raises divided by calls. 1 is balanced; above 3 is aggressive.',
  cbet: 'Continuation bet: share of flops where the preflop raiser bet when it had the chance.',
  fold_to_cbet: 'Share of continuation bets faced that it folded to.',
  wtsd: 'Went to showdown: share of hands that saw the flop and reached showdown.',
  wsd: 'Won money at showdown: share of showdowns it won.',
  fold_when_check_free: 'Share of decisions where it folded although checking was free. Always a mistake.',
  miss_rate: 'Share of decisions where its own reply was still illegal or unreadable after a retry, so the engine checked or folded for it.',
};
