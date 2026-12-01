import { describe, expect, it } from 'vitest';
import { DASH, MIN_PAIR_HANDS, MUTED, type ModelStats, chips, ciHalf, ciTitle, matchupField, modelHref, modelSlug, netColor, noHandsRow, pct, plural, topMatchups } from './stats';

const withCi = (bb100_ci: [number, number] | null) => ({ bb100_ci }) as ModelStats;

describe('the stats figures', () => {
  it('sign whole chips with a true minus', () => {
    expect(chips(1234.4)).toBe('+1,234');
    expect(chips(-50)).toBe('−50');
    expect(chips(0)).toBe('0');
  });

  it('round a rate to a whole percent, and dash one with nothing to count', () => {
    expect(pct(0.456)).toBe('46%');
    expect(pct(0)).toBe('0%');
    expect(pct(1)).toBe('100%');
    expect(pct(null)).toBe(DASH);
  });

  it('count a word, grouped, plural but for one', () => {
    expect(plural(1, 'hand')).toBe('1 hand');
    expect(plural(0, 'hand')).toBe('0 hands');
    expect(plural(1234, 'hand')).toBe('1,234 hands');
  });

  it('colour a win green, a loss red and nothing muted', () => {
    expect(netColor(3)).toBe('rgb(15, 123, 108)');
    expect(netColor(-3)).toBe('rgb(200, 50, 50)');
    expect(netColor(0)).toBe(MUTED);
  });

  it("give bb/100's 95% range as its hover text and half its width", () => {
    expect(ciTitle(withCi([148.4, 462.2]))).toBe('95% range: +148 to +462');
    expect(ciTitle(withCi([-20, 5]))).toBe('95% range: −20 to +5');
    expect(ciTitle(withCi(null))).toBeUndefined();
    expect(ciHalf(withCi([10, 30]))).toBe(10);
    expect(ciHalf(withCi(null))).toBeNull();
  });

  it("link a model's drawer by its slug", () => {
    expect(modelSlug('Claude Haiku 5.5')).toBe('claude-haiku-5-5');
    expect(modelSlug(' GPT-OSS 120B! ')).toBe('gpt-oss-120b');
    expect(modelHref('Kimi K2')).toBe('#model=kimi-k2');
  });
});

describe('the Matchups lineup', () => {
  const played = (name: string, bb100: number) => ({ ...noHandsRow(name), hands: 40, bb100, vs: { X: { pots: 1, net_chips: 5, hands: 3 } } });
  const STATS = [played('A', 3), played('B', -2), played('Old', 9)];
  const SEATS = ['S1', 'B', 'S2', 'A', 'S3', 'S4', 'S5', 'S6', 'S7'];
  const names = (ms: ModelStats[]) => ms.map(m => m.name);

  it('seats every seated model, those without hands as empty rows, and leaves out the unseated', () => {
    const field = matchupField(STATS, SEATS);
    expect(names(field)).toEqual(SEATS);
    expect(field.find(m => m.name === 'A')).toBe(STATS[0]);
    expect(field.filter(m => m.name.startsWith('S')).every(m => m.hands === 0 && Object.keys(m.vs).length === 0)).toBe(true);
  });

  it('adds the seated models without hands to every model with stats for All models', () => {
    expect(names(matchupField(STATS, SEATS, true))).toEqual(['A', 'B', 'Old', 'S1', 'S2', 'S3', 'S4', 'S5', 'S6', 'S7']);
  });

  it('keeps every model with stats when nobody is seated', () => {
    expect(matchupField(STATS, undefined)).toBe(STATS);
    expect(matchupField(STATS, [], true)).toBe(STATS);
    expect(matchupField([], undefined)).toEqual([]);
  });

  it('seats the seated models even when none of them has hands yet', () => {
    expect(names(matchupField([], ['P', 'Q']))).toEqual(['P', 'Q']);
  });
});

describe('the three most telling Matchups', () => {
  const m = (name: string, vs: Record<string, [number, number]>) => ({ ...noHandsRow(name), hands: 1, vs: Object.fromEntries(Object.entries(vs).map(([k, [hands, net_chips]]) => [k, { pots: 1, hands, net_chips }])) });
  const pairs = (ms: ModelStats[]) => topMatchups(ms, 10).map(p => [p.a, p.b, Math.round(p.bb * 10) / 10, p.hands]);

  it('ranks the pairs with enough hands by the size of the bb/100, either sign, and lists each pair once from the first model', () => {
    const ms = [
      m('A', { B: [200, 400], C: [150, -900], D: [100, 50] }),
      m('B', { A: [200, -400], C: [300, 1200] }),
      m('C', { A: [150, 900], B: [300, -1200] }),
      m('D', { A: [100, -50] }),
    ];
    expect(pairs(ms)).toEqual([['A', 'C', -60, 150], ['B', 'C', 40, 300], ['A', 'B', 20, 200]]);
  });

  it('fills with the pairs that share the most hands when fewer than three reach the minimum', () => {
    const ms = [
      m('A', { B: [MIN_PAIR_HANDS, 30], C: [8, 420], D: [5, 365] }),
      m('B', { A: [MIN_PAIR_HANDS, -30], D: [5, 900] }),
      m('C', { A: [8, -420] }),
      m('D', { A: [5, -365], B: [5, -900] }),
    ];
    expect(pairs(ms)).toEqual([['A', 'B', 3, MIN_PAIR_HANDS], ['A', 'C', 525, 8], ['B', 'D', 1800, 5]]);
  });

  it('reads a pair from the second model when only it has the pair, with the sign turned', () => {
    expect(pairs([m('A', {}), m('B', { A: [4, 80] })])).toEqual([['A', 'B', -200, 4]]);
  });

  it('is empty when nobody shared a hand', () => {
    expect(topMatchups([m('A', {}), m('B', { A: [0, 0] })], 10)).toEqual([]);
    expect(topMatchups([], 10)).toEqual([]);
  });

  it('matches the fixture hands: GPT-OSS 20B with Claude Haiku 5.5, then the two 5-hand pairs by size', () => {
    const ms = [
      m('GPT-OSS 20B', { 'Claude Haiku 5.5': [8, 420], 'Gemma 3 12B': [5, 365], 'Llama 3.1 8B': [3, 0] }),
      m('Llama 3.1 8B', { 'Claude Haiku 5.5': [3, 90], 'GPT-OSS 20B': [3, 0] }),
      m('Claude Haiku 5.5', { 'GPT-OSS 20B': [8, -420], 'Gemma 3 12B': [5, 35], 'Llama 3.1 8B': [3, -90] }),
      m('Gemma 3 12B', { 'Claude Haiku 5.5': [5, -35], 'GPT-OSS 20B': [5, -365] }),
    ];
    expect(pairs(ms)).toEqual([['GPT-OSS 20B', 'Claude Haiku 5.5', 525, 8], ['GPT-OSS 20B', 'Gemma 3 12B', 730, 5], ['Claude Haiku 5.5', 'Gemma 3 12B', 70, 5]]);
  });
});
