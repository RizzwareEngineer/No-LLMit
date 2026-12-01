import { describe, expect, it } from 'vitest';
import { DASH, MUTED, type ModelStats, chips, ciHalf, ciTitle, matchupField, modelHref, modelSlug, netColor, noHandsRow, pct, plural } from './stats';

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
