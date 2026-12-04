import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { EARLY_STREAM, GameStream, type ServerMessage } from './api';
import type { StatsResponse } from './stats';
import { type Tables, applyMessage, applyStats } from './stream';

type Wire = { m: ServerMessage; id?: number };
let opened: FakeEventSource[] = [];
class FakeEventSource {
  static CLOSED = 2;
  readyState = 0;
  lastEventId = '';
  onopen: ((e: Event) => void) | null = null;
  onerror: ((e: Event) => void) | null = null;
  onmessage: ((e: { data: string; lastEventId: string }) => void) | null = null;
  constructor(readonly url: string) { opened.push(this); }
  close() { this.readyState = 2; }
  open() { this.readyState = 1; this.onopen?.(new Event('open')); }
  deliver(ws: Wire[]) {
    for (const w of ws) {
      this.onmessage?.({ data: JSON.stringify(w.m), lastEventId: this.lastEventId });
      if (w.id !== undefined) this.lastEventId = String(w.id);
    }
  }
  drop() { this.onerror?.(new Event('error')); }
}

const m = (seq: number, type: string, payload: unknown, table?: string) => ({ seq, type, payload, ...(table ? { table } : {}) }) as ServerMessage;
const gs = (handNumber: number, more: Record<string, unknown> = {}) => ({ handNumber, players: [], pot: 0, ...more });
const seat = (playerIdx: number, playerName: string) => ({ playerIdx, playerName });
const pnlA0 = { hands: 3, models: [{ name: 'A', net: 5 }] }, pnlA1 = { hands: 4, models: [{ name: 'A', net: 9 }] }, pnlB0 = { hands: 2, models: [] };
const row = (state: unknown, stats: unknown, more: Record<string, unknown> = {}) => ({ startingStack: 2000, stats, state, turn: null, turnApplied: false, notice: null, buttonCards: [], buttonWinner: null, ...more });

const S0 = m(10, 'snapshot', { tables: { tbl_a: row(gs(4), pnlA0), tbl_b: row(gs(7), pnlB0, { notice: { kind: 'cap', message: 'old' } }) } });
const F0 = m(9, 'stats', { generated_at: 'a', partial: false, seated: [], models: [{ name: 'A', hands: 1, cumulative_bb: [[1, 1]] }, { name: 'B', hands: 1 }] });
const RING = [
  m(11, 'hand_start', { handNumber: 5 }, 'tbl_a'),
  m(12, 'button_card', { ...seat(0, 'A'), card: 'Ah' }, 'tbl_a'),
  m(13, 'button_card', { ...seat(1, 'B'), card: 'Kd' }, 'tbl_a'),
  m(14, 'button_winner', seat(0, 'A'), 'tbl_a'),
  m(15, 'game_state', gs(5), 'tbl_a'),
  m(16, 'llm_thinking', { turn: 1, ...seat(1, 'B'), budgetMs: 45000, elapsedMs: 0 }, 'tbl_a'),
  m(17, 'table_notice', { kind: 'cap', message: 'x' }, 'tbl_b'),
  m(18, 'llm_action', { turn: 1, ...seat(1, 'B'), action: 'CALL', amount: 20, reason: 'odds' }, 'tbl_a'),
  m(19, 'stats', { generated_at: 'b', partial: false, seated: [], model_names: ['A', 'B'], changed: [{ name: 'A', hands: 2, cumulative_bb: [[2, 3]], cumulative_bb_from: 1 }] }),
  m(20, 'table_stats', pnlA1, 'tbl_a'),
  m(21, 'game_state', gs(5, { pot: 40 }), 'tbl_a'),
  m(22, 'hand_start', { handNumber: 8 }, 'tbl_b'),
  m(23, 'game_state', gs(8), 'tbl_b'),
  m(24, 'hand_start', { handNumber: 6 }, 'tbl_a'),
  m(25, 'game_state', gs(6), 'tbl_a'),
];
const SN = m(25, 'snapshot', { tables: { tbl_a: row(gs(6), pnlA1), tbl_b: row(gs(8), pnlB0) } });
const FN = m(19, 'stats', { generated_at: 'b', partial: false, seated: [], models: [{ name: 'A', hands: 2, cumulative_bb: [[1, 1], [2, 3]] }, { name: 'B', hands: 1 }] });

type Snap = { snapshot: ServerMessage; stats: ServerMessage };
class FakeEngine {
  published: number;
  constructor(readonly base: number, readonly ring: number, readonly frames: ServerMessage[], readonly snaps: Record<number, Snap>, start: number) { this.published = start; }
  wire = (f: ServerMessage): Wire => ({ m: f, id: this.base + f.seq });
  live = (from: number, to: number) => this.frames.filter(f => f.seq > from && f.seq <= to).map(this.wire);
  serve(url: string): Wire[] {
    const q = new URL(url).searchParams.get('lastEventId');
    const id = q === null ? NaN : Number(q);
    const last = Number.isSafeInteger(id) && id >= this.base && id - this.base <= this.published ? id - this.base : null;
    if (last !== null && this.published - last <= this.ring && this.frames.some(f => f.seq === last + 1) || last === this.published) return this.live(last!, this.published);
    const s = this.snaps[this.published];
    return last !== null && s.stats.seq <= last ? [{ m: s.snapshot }] : [{ m: s.snapshot }, { m: s.stats }];
  }
}

const reduce = (frames: ServerMessage[]) => {
  let tables: Tables = {}, stats: StatsResponse | null = null;
  for (const f of frames) {
    if (f.type === 'stats') stats = applyStats(stats, f.payload as StatsResponse);
    else tables = applyMessage(tables, f, 1000 * f.seq);
  }
  return { tables, stats };
};

const client = () => {
  const got: ServerMessage[] = [], statuses: string[] = [];
  const s = new GameStream();
  s.onMessage = f => got.push(f);
  s.onStatus = st => statuses.push(st);
  return { s, got, statuses };
};

const BASE = 1_780_000_000_000_000;
const engine = (ring = 50, base = BASE) => new FakeEngine(base, ring, RING, { 10: { snapshot: S0, stats: F0 }, 25: { snapshot: SN, stats: FN } }, 10);

const firstVisit = (e: FakeEngine, k: number) => {
  const c = client();
  c.s.connect().catch(() => {});
  const es = opened.at(-1)!;
  es.open();
  es.deliver(e.serve(es.url));
  es.deliver(e.live(10, k));
  return { ...c, es };
};

const reconnect = (e: FakeEngine) => {
  vi.advanceTimersByTime(30_000);
  const es = opened.at(-1)!;
  es.open();
  const sent = e.serve(es.url);
  es.deliver(sent);
  return { es, sent };
};

describe('a dropped stream resumes where it left off and ends in the same state as a full snapshot', () => {
  beforeEach(() => {
    opened = [];
    vi.stubGlobal('EventSource', FakeEventSource);
    vi.useFakeTimers();
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  const reference = reduce([S0, F0, ...RING]);

  it('asks for the frames after the last one it applied and gets only those, for a drop after every frame', () => {
    for (let k = 12; k < 25; k++) {
      opened = [];
      const e = engine();
      const b = firstVisit(e, k);
      b.es.drop();
      e.published = 25;
      const { es, sent } = reconnect(e);
      expect(new URL(es.url).searchParams.get('lastEventId'), `drop after ${k}`).toBe(String(BASE + k));
      expect(sent.map(w => w.m.seq)).toEqual(RING.filter(f => f.seq > k).map(f => f.seq));
      expect(b.statuses).toEqual(['open', 'reconnecting', 'open']);
      expect(reduce(b.got), `drop after ${k}`).toEqual(reference);
    }
  });

  it('resumes again after a resumed connection drops, learning the id from the resumed frames', () => {
    const e = engine();
    const b = firstVisit(e, 14);
    b.es.drop();
    e.published = 18;
    reconnect(e).es.drop();
    e.published = 25;
    const { es, sent } = reconnect(e);
    expect(new URL(es.url).searchParams.get('lastEventId')).toBe(String(BASE + 18));
    expect(sent[0].m.seq).toBe(19);
    expect(reduce(b.got)).toEqual(reference);
  });

  it('asks for the full snapshot when it has not seen an id since the last snapshot', () => {
    for (const k of [10, 11]) {
      opened = [];
      const e = engine();
      const b = firstVisit(e, k);
      b.es.drop();
      e.published = 25;
      const { es, sent } = reconnect(e);
      expect(es.url).not.toContain('lastEventId');
      expect(sent.map(w => w.m.type)).toEqual(['snapshot', 'stats']);
      expect(reduce(b.got), `drop after ${k}`).toEqual(reference);
    }
  });

  it('ends at the same state through a snapshot, with and without the full stats, when the ring no longer covers the gap', () => {
    for (const [k, ring] of [[13, 5], [21, 3]] as const) {
      opened = [];
      const e = engine(ring);
      const b = firstVisit(e, k);
      b.es.drop();
      e.published = 25;
      reconnect(e);
      expect(reduce(b.got)).toEqual(reference);
    }
  });

  it('after an engine restart the old id is refused and the page holds exactly what a fresh visitor gets', () => {
    const S1 = m(3, 'snapshot', { tables: { tbl_c: row(gs(1), pnlB0) } });
    const F1 = m(2, 'stats', { generated_at: 'z', partial: true, seated: [], models: [{ name: 'C', hands: 0 }] });
    const restarted = new FakeEngine(BASE + 5_000_000, 50, [], { 3: { snapshot: S1, stats: F1 } }, 3);
    const b = firstVisit(engine(), 16);
    b.es.drop();
    const { es, sent } = reconnect(restarted);
    expect(new URL(es.url).searchParams.get('lastEventId')).toBe(String(BASE + 16));
    expect(sent.map(w => w.m.type)).toEqual(['snapshot', 'stats']);
    const fresh = reduce([S1, F1]);
    expect(reduce(b.got)).toEqual(fresh);
    expect(Object.keys(reduce(b.got).tables)).toEqual(['tbl_c']);
    restarted.frames.push(m(4, 'hand_start', { handNumber: 2 }, 'tbl_c'), m(5, 'game_state', gs(2), 'tbl_c'));
    es.deliver(restarted.live(3, 5));
    es.drop();
    restarted.published = 5;
    expect(new URL(reconnect(restarted).es.url).searchParams.get('lastEventId')).toBe(String(BASE + 5_000_000 + 5));
  });

  it('tracks the ids of the early stream the inline script opened and resumes from them', () => {
    vi.stubGlobal('window', globalThis);
    new Function(EARLY_STREAM)();
    const early = opened[0];
    const e = engine();
    early.readyState = 1;
    early.deliver(e.serve(early.url));
    early.deliver(e.live(10, 15));
    const b = client();
    b.s.connect().catch(() => {});
    expect(opened.length, 'the early stream is adopted, not reopened').toBe(1);
    early.deliver(e.live(15, 17));
    early.drop();
    expect(early.readyState).toBe(2);
    e.published = 25;
    const { es, sent } = reconnect(e);
    expect(new URL(es.url).searchParams.get('lastEventId')).toBe(String(BASE + 17));
    expect(sent[0].m.seq).toBe(18);
    expect(reduce(b.got)).toEqual(reference);
  });
});
