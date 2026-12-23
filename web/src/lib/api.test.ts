import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { frameOf, moveOf, rowOf, turnOf } from '../../tests/fixture/rows';
import { EARLY_STREAM, GameStream } from './api';
import type { StreamFrame, TablePayload } from './contract';
import type { StatsResponse } from './stats';
import { type Tables, applyStats, applyTables } from './stream';

type Wire = { m: StreamFrame; id?: number };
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
      if (w.id !== undefined) this.lastEventId = String(w.id);
      this.onmessage?.({ data: JSON.stringify(w.m), lastEventId: this.lastEventId });
    }
  }
  drop() { this.onerror?.(new Event('error')); }
}

const gs = (handNumber: number, more: Record<string, unknown> = {}) => ({ handNumber, players: [], pot: 0, ...more });
const cards = [{ playerIdx: 0, playerName: 'A', card: 'Ah' }, { playerIdx: 1, playerName: 'B', card: 'Kd' }], buttonWinner = { playerIdx: 0, playerName: 'A' };
const thinks = turnOf(1, 1, 'B', { startedAt: 16_000 }), acts = { ...thinks, move: moveOf('CALL', 20, 'odds', { at: 18_000 }) };

type Change = { table: string; row: TablePayload } | { whole: unknown; change: unknown };
const table = (key: string, row: TablePayload): Change => ({ table: key, row });
const FIRST = 10;
const CHANGES: Change[] = [
  table('tbl_a', rowOf(gs(4))),
  table('tbl_b', rowOf(gs(7), { notice: { kind: 'cap', message: 'old' } })),
  table('tbl_d', rowOf(gs(2))),
  ...Array.from({ length: 6 }, (_, i) => table('tbl_a', rowOf(gs(4, { pot: i })))),
  { whole: { generated_at: 'a', seated: [], models: [{ name: 'A', hands: 1, cumulative_bb: [[1, 1]] }, { name: 'B', hands: 1 }] }, change: null },
  table('tbl_a', rowOf(gs(5))),
  table('tbl_a', rowOf(gs(5), { buttonCards: cards })),
  table('tbl_a', rowOf(gs(5), { buttonCards: cards, buttonWinner })),
  table('tbl_a', rowOf(gs(5), { turn: thinks })),
  table('tbl_b', rowOf(gs(7), { notice: { kind: 'cap', message: 'x' } })),
  table('tbl_a', rowOf(gs(5), { turn: acts })),
  { whole: { generated_at: 'b', seated: [], models: [{ name: 'A', hands: 2, cumulative_bb: [[1, 1], [2, 3]] }, { name: 'B', hands: 1 }] },
    change: { generated_at: 'b', seated: [], model_names: ['A', 'B'], changed: [{ name: 'A', hands: 2, cumulative_bb: [[2, 3]], cumulative_bb_from: 1 }] } },
  table('tbl_d', rowOf(gs(2), { notice: { kind: 'cap', message: 'd' } })),
  table('tbl_a', rowOf(gs(5, { pot: 40 }), { turn: { ...acts, applied: true } })),
  table('tbl_b', rowOf(gs(8))),
  { whole: { generated_at: 'c', seated: [], models: [{ name: 'A', hands: 2, cumulative_bb: [[1, 1], [2, 3]] }, { name: 'B', hands: 2 }] },
    change: { generated_at: 'c', seated: [], model_names: ['A', 'B'], changed: [{ name: 'B', hands: 2 }] } },
  table('tbl_a', rowOf(gs(6), { turn: turnOf(1, 0, 'A', { startedAt: 21_000 }) })),
];
const LAST = CHANGES.length;

class FakeEngine {
  published = FIRST;
  constructor(readonly base: number, readonly changes: Change[]) {}
  since(last: number, first: boolean, known: boolean): Wire[] {
    const now = 1000 * this.published, id = this.base + this.published;
    const numbered = this.changes.slice(0, this.published).map((c, i) => ({ c, n: i + 1 }));
    const rows = Object.fromEntries(numbered.flatMap(({ c, n }) => ('table' in c && n > last ? [[c.table, c.row]] : [])));
    const stats = numbered.filter(({ c }) => 'whole' in c), newest = stats.at(-1), before = stats.at(-2)?.n ?? 0;
    const blocks: Wire[] = [];
    if (first || Object.keys(rows).length) blocks.push({ m: frameOf(rows, now, known ? {} : { all: true }) });
    if (newest && newest.n > last && 'whole' in newest.c) blocks.push({ m: { now, stats: (known && last >= before ? newest.c.change : newest.c.whole) as StreamFrame['stats'] } });
    if (blocks.length) blocks.at(-1)!.id = id;
    return blocks;
  }
  live(to: number): Wire[] {
    const sent: Wire[] = [];
    while (this.published < to) sent.push(...this.since(this.published++, false, true));
    return sent;
  }
  serve(url: string): Wire[] {
    const id = Number(new URL(url).searchParams.get('lastEventId') ?? NaN), last = id - this.base;
    return last >= 0 && last <= this.published ? this.since(last, true, true) : this.since(0, true, false);
  }
}

const reduce = (frames: StreamFrame[]) => {
  let tables: Tables = {}, stats: StatsResponse | null = null;
  for (const f of frames) {
    if (f.stats) stats = applyStats(stats, f.stats as StatsResponse);
    tables = applyTables(tables, f, f.now);
  }
  return JSON.parse(JSON.stringify({ tables, stats }, (k, v) => (k === 'id' ? 0 : v))) as { tables: Tables; stats: StatsResponse };
};

const client = () => {
  const got: StreamFrame[] = [], firsts: StreamFrame[] = [], statuses: string[] = [];
  const s = new GameStream();
  s.onMessage = (f, _, first) => { got.push(f); if (first) firsts.push(f); };
  s.onStatus = st => statuses.push(st);
  return { s, got, firsts, statuses };
};

const BASE = 1_780_000_000_000_000;
const engine = (base = BASE) => new FakeEngine(base, CHANGES);

const firstVisit = (e: FakeEngine, k: number) => {
  const c = client();
  c.s.connect().catch(() => {});
  const es = opened.at(-1)!;
  es.open();
  es.deliver(e.serve(es.url));
  es.deliver(e.live(k));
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

describe('a dropped stream resumes where it left off and ends in the same state as a viewer who never dropped', () => {
  let reference: ReturnType<typeof reduce>;
  beforeEach(() => {
    opened = [];
    vi.stubGlobal('EventSource', FakeEventSource);
    vi.useFakeTimers();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    reference = reduce(firstVisit(engine(), LAST).got);
    opened = [];
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  const asked = (es: FakeEventSource) => new URL(es.url).searchParams.get('lastEventId');

  it('asks for what came after the last update it applied and gets only that, for a drop after every update', () => {
    for (let k = FIRST; k < LAST; k++) {
      opened = [];
      const e = engine(), b = firstVisit(e, k);
      b.es.drop();
      e.published = LAST;
      const { es, sent } = reconnect(e);
      expect(asked(es), `drop after ${k}`).toBe(String(BASE + k));
      expect(sent.some(w => w.m.all), 'nothing it already holds is sent again').toBe(false);
      expect(b.statuses).toEqual(['open', 'reconnecting', 'open']);
      expect(b.firsts, 'the page is told which update opens each connection').toEqual([b.got[0], sent[0].m]);
      expect(reduce(b.got), `drop after ${k}`).toEqual(reference);
    }
  });

  it('resumes again after a resumed connection drops, learning the id from the resumed update', () => {
    const e = engine(), b = firstVisit(e, 14);
    b.es.drop();
    e.published = 18;
    reconnect(e).es.drop();
    e.published = LAST;
    const { es } = reconnect(e);
    expect(asked(es)).toBe(String(BASE + 18));
    expect(reduce(b.got)).toEqual(reference);
  });

  it('asks for everything when it dropped before the first update was complete, and again from its old place when a resumed one was cut between the tables and the statistics', () => {
    const e = engine(), b = client();
    b.s.connect().catch(() => {});
    const cut = opened.at(-1)!;
    cut.open();
    cut.deliver(e.serve(cut.url).slice(0, 1));
    cut.drop();
    const { es } = reconnect(e);
    expect(es.url).not.toContain('lastEventId');
    es.drop();
    e.published = LAST;
    vi.advanceTimersByTime(30_000);
    const again = opened.at(-1)!;
    again.open();
    again.deliver(e.serve(again.url).slice(0, 1));
    again.drop();
    expect(asked(reconnect(e).es)).toBe(String(BASE + FIRST));
    expect(reduce(b.got)).toEqual(reference);
  });

  it('asks again for an update that the page failed to apply', () => {
    const e = engine(), b = firstVisit(e, 14), take = b.s.onMessage!;
    b.s.onMessage = () => { throw new Error('not applied'); };
    b.es.deliver(e.live(15));
    b.s.onMessage = take;
    b.es.drop();
    e.published = LAST;
    expect(asked(reconnect(e).es)).toBe(String(BASE + 14));
    expect(reduce(b.got)).toEqual(reference);
  });

  it('after an engine restart the old id is refused and the page holds exactly what a fresh visitor gets', () => {
    const NEW = BASE + 5_000_000;
    const changes: Change[] = [table('tbl_c', rowOf(gs(1))), { whole: { generated_at: 'z', seated: [], models: [{ name: 'C', hands: 0 }] }, change: null }, table('tbl_c', rowOf(gs(2)))];
    const restarted = new FakeEngine(NEW, changes);
    restarted.published = 2;
    const b = firstVisit(engine(), 16);
    b.es.drop();
    const { es, sent } = reconnect(restarted);
    expect(asked(es)).toBe(String(BASE + 16));
    expect(sent[0].m.all).toBe(true);
    expect(reduce(b.got)).toEqual(reduce(sent.map(w => w.m)));
    expect(Object.keys(reduce(b.got).tables)).toEqual(['tbl_c']);
    es.deliver(restarted.live(3));
    es.drop();
    expect(asked(reconnect(restarted).es)).toBe(String(NEW + 3));
  });

  it('tracks the ids of the early stream the inline script opened and resumes from them', () => {
    vi.stubGlobal('window', globalThis);
    new Function(EARLY_STREAM)();
    const early = opened[0], e = engine();
    early.readyState = 1;
    early.deliver(e.serve(early.url));
    early.deliver(e.live(15));
    const b = client();
    b.s.connect().catch(() => {});
    expect(opened.length, 'the early stream is adopted, not reopened').toBe(1);
    early.deliver(e.live(17));
    early.drop();
    expect(early.readyState).toBe(2);
    e.published = LAST;
    const { es } = reconnect(e);
    expect(asked(es)).toBe(String(BASE + 17));
    expect(reduce(b.got)).toEqual(reference);
  });
});
