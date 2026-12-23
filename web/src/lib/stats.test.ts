import { describe, expect, it } from 'vitest';
import type { StatsResponse } from './stats';
import { type ModelStats, bb100Among, bb100Of, chips, ciHalf, leaderBy, netColor, matchupField, ALL_TABLES, tableMatchups, modelSlug, noHandsRow, statsFields } from './stats';

const model = (m: Partial<ModelStats>) => m as ModelStats;
const withCi = (bb100_ci: [number, number] | null) => ({ bb100_ci }) as ModelStats;

describe('the stats figures', () => {
  it('computes bb100Of, bb100Among and leaderBy', () => {
    expect(bb100Of(500, 10, 200)).toBe(25);
    expect(bb100Of(5, 10, 0)).toBeNull();
    const vs = { B: { pots: 3, net_chips: 300, hands: 100 }, C: { pots: 1, net_chips: -100, hands: 300 }, D: { pots: 1, net_chips: 900, hands: 10 } };
    const among = bb100Among(model({ name: 'A', vs }), new Set(['A', 'B', 'C']), 10);
    expect([among.hands, among.net, among.bb100], 'the shown opponents only, weighted by hands together').toEqual([400, 200, 5]);
    expect(leaderBy([{ hands: 600, bb100: 2 }, { hands: 499, bb100: 9 }, { hands: 500, bb100: 5 }])?.bb100, 'MIN_HANDS, then bb/100').toBe(5);
    expect(leaderBy([{ hands: 10, bb100: 1 }])).toBeNull();
  });

  it("give half the width of bb/100's 95% range as its ± figure", () => {
    expect(ciHalf(withCi([10, 30]))).toBe(10);
    expect(ciHalf(withCi(null))).toBeNull();
  });

  it('draws a net win in the win colour, a net loss in the loss colour, and break-even muted', () => {
    expect(netColor(250)).toBe('var(--win)');
    expect(netColor(-250)).toBe('var(--loss)');
    expect(netColor(0)).toBe('rgba(55, 53, 47, 0.72)');
  });

  it('shows chip figures as whole numbers with a sign', () => {
    expect(chips(1234.5)).toBe('+1,235');
    expect(chips(-80.4)).toBe('−80');
    expect(chips(12)).toBe('+12');
  });

  it("name a model's drawer by its slug", () => {
    expect(modelSlug('Claude Haiku 5.5')).toBe('claude-haiku-5-5');
    expect(modelSlug(' GPT-OSS 120B! ')).toBe('gpt-oss-120b');
  });
});

describe('the Matchups lineup', () => {
  const played = (name: string, bb100: number) => ({ ...noHandsRow(name), hands: 40, bb100, vs: { X: { pots: 1, net_chips: 5, hands: 3 } } });
  const STATS = [played('A', 3), played('B', -2), played('Old', 9)];
  const SEATS = ['S1', 'B', 'S2', 'A', 'S3', 'S4', 'S5', 'S6', 'S7'];
  const names = (ms: ModelStats[]) => ms.map(m => m.name);

  it('seats every seated model, those without hands as empty rows, leaves out the unseated, and keeps every model with stats when nobody is seated', () => {
    const field = matchupField(STATS, SEATS);
    expect(names(field)).toEqual(SEATS);
    expect(field.find(m => m.name === 'A')).toBe(STATS[0]);
    expect(field.filter(m => m.name.startsWith('S')).every(m => m.hands === 0 && Object.keys(m.vs).length === 0)).toBe(true);
    expect(names(matchupField([], ['P', 'Q'])), 'seated with no hands yet').toEqual(['P', 'Q']);
    expect(matchupField(STATS, undefined), 'nobody seated keeps every model with stats').toBe(STATS);
    expect(matchupField(STATS, [])).toBe(STATS);
    expect(matchupField([], undefined)).toEqual([]);
  });

  it('gives Matchups every seated model and the other cards those with stats, and nothing before the stats arrive', () => {
    const data = { models: STATS, seated: SEATS, scope: { big_blind: 20, hands: 40 } } as unknown as StatsResponse;
    const { models, field, muField, bigBlind, hands } = statsFields(data);
    expect(names(muField)).toEqual(SEATS);
    expect(names(field)).toEqual(['A', 'B']);
    expect(models).toBe(STATS);
    expect([bigBlind, hands]).toEqual([20, 40]);
    expect(statsFields(null)).toEqual({ models: [], seated: undefined, field: [], muField: [], bigBlind: 10, hands: undefined });
  });
});

describe('the Matchups of one table', () => {
  const row = (name: string, hands: number, bb100: number) => ({ ...noHandsRow(name), hands, bb100, net_chips: bb100 * hands, vs: { X: { pots: 2, net_chips: 9, hands } } });
  const at = (name: string, hands: number, bb100: number) => ({ name, hands, net_chips: bb100 * hands, bb100, vs: { A: { pots: 3, net_chips: 48, hands } } });
  const data: Pick<StatsResponse, 'models' | 'tables' | 'seated'> = {
    models: [row('A', 30, 4), row('B', 20, -1), row('C', 0, 0), row('Left', 50, 9)],
    tables: [{ key: '1-2-200bb', hands: 12, models: [{ ...at('B', 12, 4), net_chips: 48, bb100: 20 }, at('Left', 40, 7), { ...at('Gone', 0, 0), vs: {} as Record<string, never> }] }],
    seated: ['C', 'B', 'S3'],
  };
  const names = (ms: ModelStats[]) => ms.map(m => m.name);

  it('shows every model with hands for All tables, seated or not', () => {
    expect(names(tableMatchups(data, ALL_TABLES))).toEqual(['A', 'B', 'Left']);
    expect(tableMatchups(null, ALL_TABLES)).toEqual([]);
  });

  it('shows only the seated models at one table, in seat order, those without hands there as empty rows, and the models with hands there when nobody is seated', () => {
    const field = tableMatchups(data, '1-2-200bb');
    expect(names(field)).toEqual(['C', 'B', 'S3']);
    expect(field.filter(m => m.name !== 'B').every(m => m.hands === 0 && Object.keys(m.vs).length === 0)).toBe(true);
    expect(names(tableMatchups(data, '5-10-200bb')), 'a table without stats yet').toEqual(['C', 'B', 'S3']);
    expect(tableMatchups(data, '5-10-200bb').every(m => m.hands === 0)).toBe(true);
    expect(names(tableMatchups({ ...data, seated: undefined }, '1-2-200bb')), 'nobody seated').toEqual(['B', 'Left']);
    expect(tableMatchups({ ...data, seated: undefined }, '5-10-200bb')).toEqual([]);
  });

  it("takes a table's hands, bb/100 and pairs only from that table and keeps the model's other columns", () => {
    const b = tableMatchups(data, '1-2-200bb')[1];
    expect([b.name, b.hands, b.bb100, b.net_chips, b.vs]).toEqual(['B', 12, 20, 48, { A: { pots: 3, net_chips: 48, hands: 12 } }]);
    expect(b.model).toBe(data.models[1].model);
  });
});
