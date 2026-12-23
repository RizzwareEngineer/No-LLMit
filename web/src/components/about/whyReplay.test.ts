import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { applyTables, type Tables } from '@/lib/stream';
import {
  WHY_MS, quoteFeatured, pillLabel, resultLine, sourceLine, stopOf, whyBeats, whyFrames, whyHand, whyHands, whyPicks,
  type WhyExamples,
} from './whyReplay';

const EXAMPLES = JSON.parse(readFileSync(new URL('../../../public/why-hands.json', import.meta.url), 'utf8')) as WhyExamples;
const PICKED = EXAMPLES.picks.flatMap(e => (e.hand ? [e] : []));
const HANDS = whyHands(EXAMPLES);
const BEATS = HANDS.map(whyBeats);

describe('the Why hands', () => {
  it('mark the decision each pick names, made by its model, and give each chip the hand of its model', () => {
    HANDS.forEach((h, i) => {
      expect([h.featured.turn, h.featured.playerName]).toEqual([PICKED[i].n, PICKED[i].player]);
      expect(h.decisions.filter(d => d === h.featured)).toHaveLength(1);
      expect(PICKED[i].hand).toBe(String(h.handNumber));
    });
    const picks = whyPicks(EXAMPLES.picks);
    expect(picks.map(p => [p.player, p.hand === null])).toEqual(EXAMPLES.picks.map(e => [e.player, !e.hand]));
    expect(picks.filter(p => p.hand === null).map(p => p.player)).toEqual(['DeepSeek V4 Flash', 'Qwen 3.7 Flash']);
    for (const p of picks) if (p.hand !== null) expect(HANDS[p.hand].featured.playerName, p.player).toBe(p.player);
  });

  it('list every decision once, in order, with the rows it came from and the street it was made on', () => {
    for (const h of HANDS) {
      expect(h.decisions.map(d => d.turn)).toEqual(h.rows.filter(r => r.turn?.move && !r.turn.applied).map((_, i) => i + 1));
      for (const d of h.decisions) {
        const [thinking, acted, applied] = [d.thinking, d.acted, d.applied].map(i => h.rows[i].turn!);
        expect([thinking, acted, applied].map(t => [t.turn, t.playerIdx, !!t.move, !!t.applied])).toEqual([[d.turn, d.playerIdx, false, false], [d.turn, d.playerIdx, true, false], [d.turn, d.playerIdx, true, true]]);
        expect(acted.move!.reason).toBe(d.reason);
        const before = h.rows[d.thinking - 1].state;
        expect(d.street).toBe(before.street);
        expect(before.currentPlayerIdx).toBe(d.playerIdx);
      }
    }
  });

  it('run hand 71 out street by street after its last decision, and end hand 112 on the flop', () => {
    const states = (n: number) => {
      const h = HANDS.find(x => x.handNumber === n)!;
      return h.rows.slice(h.decisions.at(-1)!.applied).map(r => r.state);
    };
    expect(states(71).map(g => g.communityCards.length)).toEqual([0, 3, 4, 5, 5]);
    expect(states(112).map(g => g.communityCards.length)).toEqual([3]);
  });

  it('fail loudly when a pick names a decision the hand does not have, or the hand does not end', () => {
    const file = EXAMPLES.hands['29'];
    for (const n of [0, 17, 99]) expect(() => whyHand(file, n), String(n)).toThrow(`hand 29 has no finished decision ${n}`);
    expect(() => whyHand([], 3)).toThrow('no finished decision 3');
    expect(() => whyHand(file.slice(0, -1), 16)).toThrow('hand 29 has no finished decision 16');
  });
});

describe('the replay timing', () => {
  it('stops on the featured decision when the model answers, before the table applies it', () => {
    HANDS.forEach((h, i) => {
      const beats = BEATS[i], stop = stopOf(beats), d = h.featured;
      expect(stop).toBeGreaterThan(0);
      expect(beats.filter(b => b.kind === 'stop')).toHaveLength(1);
      expect(beats[stop]).toEqual({ upto: d.acted + 1, ms: 5000, kind: 'stop' });
      expect(beats[stop - 1]).toEqual({ upto: d.thinking + 1, ms: WHY_MS.think, kind: 'think' });
      expect(beats[stop + 1]).toEqual({ upto: d.applied + 1, ms: WHY_MS.after, kind: 'act' });
      const shown = whyFrames(h, beats[stop]);
      expect(shown.at(-1)!.tables![h.table].turn).toMatchObject({ playerIdx: d.playerIdx, move: { reason: d.reason } });
      const tables = shown.reduce<Tables>((t, m) => applyTables(t, m, 0), {});
      const view = tables[h.table];
      expect(view.display).toMatchObject({ phase: 'reasoning', playerIdx: d.playerIdx, reason: d.reason, action: d.action });
      expect(view.gameState!.currentPlayerIdx).toBe(d.playerIdx);
      const after = whyFrames(h, beats[stop + 1]).reduce<Tables>((t, m) => applyTables(t, m, 0), {})[h.table];
      expect(after.display!.phase).toBe('revealed');
    });
  });

  it('plays every row once and in order', () => {
    HANDS.forEach((h, i) => {
      const ups = BEATS[i].map(b => b.upto);
      for (let j = 1; j < ups.length; j++) expect(ups[j]).toBeGreaterThanOrEqual(ups[j - 1]);
      const steps = new Set<number>();
      for (let j = 1; j < ups.length; j++) for (let f = ups[j - 1]; f < ups[j]; f++) steps.add(f);
      expect(steps.size + 1).toBe(h.rows.length);
    });
  });
});

describe('the lines beside the table', () => {
  it('shows the all-in the model said on the seat once the move is applied, with the chips the engine moved', () => {
    const h = HANDS[4], d = h.featured, beats = BEATS[4], stop = stopOf(beats);
    const at = whyFrames(h, beats[stop]).reduce<Tables>((t, m) => applyTables(t, m, 0), {})[h.table];
    expect(at.display).toMatchObject({ phase: 'reasoning', action: 'ALL_IN', amount: 0 });
    const after = whyFrames(h, beats[stop + 1]).reduce<Tables>((t, m) => applyTables(t, m, 0), {})[h.table];
    const p = after.gameState!.players[d.playerIdx], was = at.gameState!.players[d.playerIdx];
    expect(p.lastAction).toBe('ALL-IN');
    expect(p.lastAmount ?? 0).toBe(0);
    expect(p.acted).toBe(true);
    expect(was.stack - p.stack).toBe(1205);
    expect(p.status).toBe('active');
  });

  it('labels the move pill with what the model did', () => {
    expect(pillLabel(HANDS[4].featured, 10)).toBe('All-in');
    expect(pillLabel(HANDS[4].featured, null)).toBe('All-in');
    expect(pillLabel(HANDS[1].featured, 10)).toBe('Call 36 BB');
    expect(pillLabel(HANDS[0].featured, 10)).toBe('Raise 3 BB');
    expect(pillLabel({ action: 'FOLD', amount: 0 }, 10)).toBe('Fold');
    expect(pillLabel({ action: 'CHECK', amount: 0 }, 10)).toBe('Check');
    expect(pillLabel({ action: 'BET', amount: 30 }, 10)).toBe('Bet 3 BB');
  });

  it('says won, lost or broke even by the net, the loss without its sign', () => {
    expect(HANDS.map(resultLine)).toEqual(['Lost 3 BB', 'Lost 96 BB', 'Lost 500 BB', 'Lost 192 BB', 'Lost 251 BB', 'Lost 350 BB', 'Lost 452 BB']);
    expect(resultLine({ net: 125, bigBlind: 10 })).toBe('Won 12.5 BB');
    expect(resultLine({ net: 0, bigBlind: 10 })).toBe('Broke even');
  });

  it('says the day, the blinds and the depth of the hand', () => {
    for (const h of HANDS) expect(sourceLine(h)).toBe('Oct 10, 2026 · 5/10 · 200 BB');
  });
});

describe('the reasoning panel during the replay', () => {
  it('shows the acting model as each decision lands, the featured reason in quotation marks, and a failed reply as the live table shows it, with no reason', () => {
    HANDS.forEach((h, i) => {
      const beats = BEATS[i], d = h.featured;
      for (const x of h.decisions) {
        const b = x === d ? stopOf(beats) : beats.findIndex(y => y.kind === 'act' && y.upto === x.applied + 1);
        const shown = whyFrames(h, beats[b]).reduce<Tables>((t, m) => applyTables(t, m, 0), {})[h.table].display;
        const p = quoteFeatured(shown, d)!;
        expect(p.playerName).toBe(x.playerName);
        expect(p.reason).toBe(x === d ? `\u201c${x.reason}\u201d` : x.reason);
      }
    });
    const h = HANDS.find(x => x.decisions.some(d => d.status !== 'ok'))!, i = HANDS.indexOf(h);
    const x = h.decisions.find(d => d.status !== 'ok')!;
    const b = BEATS[i].findIndex(y => y.kind === 'act' && y.upto === x.applied + 1);
    const shown = whyFrames(h, BEATS[i][b]).reduce<Tables>((t, m) => applyTables(t, m, 0), {})[h.table].display;
    expect(quoteFeatured(shown, h.featured)).toEqual(shown);
    expect(shown).toMatchObject({ playerName: x.playerName, reason: '', status: x.status });
  });
});
