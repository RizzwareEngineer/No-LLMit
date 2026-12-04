'use client';

import { useEffect, useState, useSyncExternalStore } from 'react';
import { API_URL } from '@/lib/api';
import type { ModelStats } from '@/lib/stats';
import { PLAY_MS, REPLAY_IDLE, type ReplayClock, replayClock, replayFrame, replayHand } from '@/lib/replay';

export { PLAY_MS };
let clock: ReplayClock = REPLAY_IDLE;
export const replaySpeed = () => clock.speed;
let progress = 1;
let frame = 0;
const subs = new Set<() => void>();
let step = 0;
const testSpeed = () => (window as { __replaySpeed?: number }).__replaySpeed;
function tick(t: number) {
  ({ progress, step } = replayFrame(clock, t, progress));
  subs.forEach(f => f());
  cancelAnimationFrame(frame);
  if (progress < 1 && clock.held === null) frame = requestAnimationFrame(tick);
}
export const playReplay = () => { clock = replayClock(clock, { type: 'play', at: performance.now(), speed: testSpeed() }); tick(clock.start!); };
export const skipReplay = () => { clock = replayClock(clock, { type: 'skip' }); tick(0); };
export const replayStarted = () => clock.start !== null;
export const pauseReplay = () => { if (progress < 1) { clock = replayClock(clock, { type: 'pause', progress }); tick(performance.now()); } };
export const resumeReplay = () => {
  if (clock.held === null) return;
  clock = replayClock(clock, { type: 'resume', at: performance.now(), speed: testSpeed() }); tick(performance.now());
};
export const seekReplay = (p: number) => { clock = replayClock(clock, { type: 'seek', to: p, at: performance.now(), progress }); tick(performance.now()); };
export const replayHeld = () => clock.held !== null;
export const replayStep = () => step;
const subscribe = (f: () => void) => { subs.add(f); return () => { subs.delete(f); }; };
export const useReplay = <T,>(select: (p: number) => T): T => useSyncExternalStore(subscribe, () => select(progress), () => select(1));
export const useReplayHeld = () => useSyncExternalStore(subscribe, replayHeld, () => false);

type Profile = Pick<ModelStats, 'hands' | 'bb100' | 'vpip' | 'pfr' | 'af'>;
export interface Timeline {
  hands: number;
  step: number;
  snaps: number[];
  profiles: Map<string, Profile>[];
  pairs: { a: string; b: string; at: number[]; sum: number[] }[];
  lineups: { from: number; to: number; seated: Set<string>; table: number; hands?: number[] }[];
  tables: string[];
  tablePairs: { table: number; a: string; b: string; at: number[]; sum: number[] }[];
  tableNets: Map<string, { at: number[]; sum: number[] }>;
}

export function lastAtOrBefore(xs: number[], x: number) {
  let lo = 0, hi = xs.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (xs[mid] <= x) lo = mid + 1;
    else hi = mid;
  }
  return lo - 1;
}

type Table = { fields: string[]; rows: (number | null)[][] };
type TimelineJson = {
  hands?: unknown; profile_step?: unknown; models?: unknown; profiles?: Table; matchups?: Table; lineups?: number[][];
  tables?: string[]; lineup_tables?: number[]; table_matchups?: Table; table_nets?: Table; hand_tables?: string; hand_table_width?: number;
};

const TABLE_DIGITS = '0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ';
function handsByTable(code: string | undefined, width = 1) {
  if (typeof code !== 'string' || !(width >= 1)) return null;
  const out = new Map<number, number[]>();
  for (let h = 1, i = 0; i + width <= code.length; h++, i += width) {
    let t = -1;
    if (code[i] !== '-') {
      t = 0;
      for (let k = i; k < i + width; k++) t = t * TABLE_DIGITS.length + TABLE_DIGITS.indexOf(code[k]);
    }
    let hands = out.get(t);
    if (!hands) out.set(t, (hands = []));
    hands.push(h);
  }
  return out;
}
export function parse(j: TimelineJson): Timeline {
  if (typeof j?.hands !== 'number' || !Array.isArray(j.models) || !Array.isArray(j.profiles?.rows) || !Array.isArray(j.matchups?.rows)) {
    throw new Error('timeline: unexpected shape');
  }
  const names = j.models as string[];
  const col = (t: Table) => Object.fromEntries(t.fields.map((f, i) => [f, i]));
  const byHand = (t: Table, h: number) => [...t.rows].sort((x, y) => x[h]! - y[h]!);
  const p = col(j.profiles!), m = col(j.matchups!);
  const snaps: number[] = [], profiles: Map<string, Profile>[] = [];
  for (const r of byHand(j.profiles!, p.hand)) {
    if (snaps.at(-1) !== r[p.hand]) { snaps.push(r[p.hand]!); profiles.push(new Map()); }
    profiles.at(-1)!.set(names[r[p.model]!], { hands: r[p.hands]!, bb100: r[p.bb100]!, vpip: r[p.vpip]!, pfr: r[p.pfr]!, af: r[p.af] });
  }
  const pairs = new Map<number, Timeline['pairs'][number]>();
  for (const r of byHand(j.matchups!, m.hand)) {
    const [a, b] = [r[m.a]!, r[m.b]!];
    let pair = pairs.get(a * names.length + b);
    if (!pair) pairs.set(a * names.length + b, (pair = { a: names[a], b: names[b], at: [], sum: [] }));
    pair.at.push(r[m.hand]!);
    pair.sum.push((pair.sum.at(-1) ?? 0) + r[m.chips]!);
  }
  const runs = (j.lineups ?? []).map((r, i) => ({ r, table: j.lineup_tables?.[i] ?? -1 })).sort((x, y) => x.r[0] - y.r[0]);
  const byTable = handsByTable(j.hand_tables, j.hand_table_width ?? 1);
  const nextAt = (i: number) => {
    for (let k = i + 1; k < runs.length; k++) if (!byTable || runs[k].table === runs[i].table) return runs[k].r[0] - 1;
    return Infinity;
  };
  const lineups = runs.map(({ r: [from, ...ms], table }, i) => ({
    from, to: nextAt(i), seated: new Set(ms.map(m => names[m])), table, ...(byTable ? { hands: byTable.get(table) ?? [] } : {}),
  }));
  const tablePairs = new Map<string, Timeline['tablePairs'][number]>();
  if (j.table_matchups?.rows) {
    const c = col(j.table_matchups);
    for (const r of byHand(j.table_matchups, c.hand)) {
      const k = `${r[c.table]}|${r[c.a]}|${r[c.b]}`;
      let pair = tablePairs.get(k);
      if (!pair) tablePairs.set(k, (pair = { table: r[c.table]!, a: names[r[c.a]!], b: names[r[c.b]!], at: [], sum: [] }));
      pair.at.push(r[c.hand]!);
      pair.sum.push((pair.sum.at(-1) ?? 0) + r[c.chips]!);
    }
  }
  const tableNets = new Map<string, { at: number[]; sum: number[] }>();
  if (j.table_nets?.rows) {
    const c = col(j.table_nets);
    for (const r of byHand(j.table_nets, c.hand)) {
      const k = `${r[c.table]}|${names[r[c.model]!]}`;
      let net = tableNets.get(k);
      if (!net) tableNets.set(k, (net = { at: [], sum: [] }));
      net.at.push(r[c.hand]!);
      net.sum.push((net.sum.at(-1) ?? 0) + r[c.chips]!);
    }
  }
  return { hands: j.hands, step: Number(j.profile_step) || 0, snaps, profiles, pairs: [...pairs.values()], lineups, tables: j.tables ?? [], tablePairs: [...tablePairs.values()], tableNets };
}

const handsIn = (r: Timeline['lineups'][number], hand: number) => {
  const to = Math.min(r.to, hand);
  if (to < r.from) return 0;
  return r.hands ? lastAtOrBefore(r.hands, to) - lastAtOrBefore(r.hands, r.from - 1) : to - r.from + 1;
};

export function handsTogetherAt(tl: Timeline, a: string, b: string, hand: number, table = -1) {
  let n = 0;
  for (const r of tl.lineups) {
    if (r.from > hand) break;
    if ((table < 0 || r.table === table) && r.seated.has(a) && r.seated.has(b)) n += handsIn(r, hand);
  }
  return n;
}

export function useTimeline(refreshKey?: number): Timeline | null {
  const [tl, setTl] = useState<Timeline | null>(null);
  useEffect(() => {
    if (refreshKey === undefined) return;
    let cancelled = false;
    fetch(`${API_URL}/api/stats/timeline`)
      .then(res => { if (!res.ok) throw new Error(`timeline ${res.status}`); return res.json(); })
      .then(j => { if (!cancelled) setTl(parse(j)); })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [refreshKey]);
  return tl;
}

export const useReplayHand = (tl: Timeline | null) => useReplay(p => (tl ? replayHand(p, tl.hands) : null));

export const useReplaySnap = (tl: Timeline | null) => useReplay(p => (tl && p < 1 ? lastAtOrBefore(tl.snaps, Math.floor(p * tl.hands)) : null));

export const syncAttrs = (tl: Timeline | null, hand: number | null) => (tl ? { 'data-sync-hand': hand ?? tl.hands } : {});

export function playedAt(tl: Timeline, name: string, hand: number) {
  const i = lastAtOrBefore(tl.snaps, hand);
  const [s0, h0] = i < 0 ? [0, 0] : [tl.snaps[i], tl.profiles[i].get(name)?.hands ?? 0];
  if (i === tl.snaps.length - 1) return h0;
  const [s1, h1] = [tl.snaps[i + 1], tl.profiles[i + 1].get(name)?.hands ?? 0];
  return h0 + ((h1 - h0) * (hand - s0)) / (s1 - s0);
}

const NOT_IN_TIMELINE = { bb100_ci: null, aiev_bb100: null, three_bet: null, cbet: null, fold_to_cbet: null, wtsd: null, wsd: null, fold_when_check_free: null, miss_rate: null };
export function profilesAt(tl: Timeline, models: ModelStats[], i: number) {
  const snap = tl.profiles[i];
  const shown = models.flatMap(m => {
    const r = snap?.get(m.name);
    return r ? [{ ...m, ...NOT_IN_TIMELINE, ...r }] : [];
  });
  return { shown, pending: models.filter(m => !snap?.has(m.name)).map(m => m.name) };
}

export function sampleAt(pts: [number, number][], ns: number[]) {
  let j = 0;
  return ns.map(n => {
    if (pts.length < 2) return pts[0]?.[1] ?? 0;
    while (j < pts.length - 2 && pts[j + 1][0] < n) j++;
    const [n0, v0] = pts[j], [n1, v1] = pts[j + 1];
    return n1 === n0 ? v1 : v0 + Math.min(1, Math.max(0, (n - n0) / (n1 - n0))) * (v1 - v0);
  });
}

const sumAt = (p: { at: number[]; sum: number[] } | undefined, hand: number) => { const i = p ? lastAtOrBefore(p.at, hand) : -1; return i < 0 ? 0 : p!.sum[i]; };

export type AtTable = { key: string; bigBlind: number };
export function matchupsAt(tl: Timeline, models: ModelStats[], hand: number, at?: AtTable): ModelStats[] {
  const table = at ? tl.tables.indexOf(at.key) : -1;
  if (at && table < 0) return models.map(m => ({ ...m, hands: 0, net_chips: 0, bb100: 0, vs: {} }));
  const vs = new Map<string, Record<string, { pots: number; net_chips: number; hands: number }>>(models.map(m => [m.name, {}]));
  for (const [i, a] of models.entries()) for (const b of models.slice(i + 1)) {
    const hands = handsTogetherAt(tl, a.name, b.name, hand, table);
    if (!hands) continue;
    vs.get(a.name)![b.name] = { pots: 0, net_chips: 0, hands };
    vs.get(b.name)![a.name] = { pots: 0, net_chips: 0, hands };
  }
  for (const p of at ? tl.tablePairs.filter(p => p.table === table) : tl.pairs) {
    const i = lastAtOrBefore(p.at, hand);
    if (i < 0) continue;
    const [ra, rb] = [vs.get(p.a)?.[p.b], vs.get(p.b)?.[p.a]];
    if (ra) ra.net_chips = p.sum[i];
    if (rb) rb.net_chips = -p.sum[i];
  }
  if (!at) return models.map(m => {
    const hands = Math.floor(playedAt(tl, m.name, hand));
    return { ...m, hands, bb100: hands ? (sampleAt(m.cumulative_bb ?? [], [hands])[0] / hands) * 100 : 0, vs: vs.get(m.name)! };
  });
  return models.map(m => {
    const hands = handsAtTable(tl, m.name, hand, table), net = sumAt(tl.tableNets.get(`${table}|${m.name}`), hand);
    return { ...m, hands, net_chips: net, bb100: hands && at.bigBlind ? (net / at.bigBlind / hands) * 100 : 0, vs: vs.get(m.name)! };
  });
}

export function handsAtTable(tl: Timeline, name: string, hand: number, table: number) {
  let n = 0;
  for (const r of tl.lineups) {
    if (r.from > hand) break;
    if (r.table === table && r.seated.has(name)) n += handsIn(r, hand);
  }
  return n;
}
