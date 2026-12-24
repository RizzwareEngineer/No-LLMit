import { describe, expect, it } from 'vitest';
import { type ModelStats, noHandsRow } from '@/lib/stats';
import { CARD_COLUMNS } from './columns';
import { dashRows, profileRows, rankedFigures } from './rows';
import { FIRST_VIEW } from './view';

const SEATED = ['a', 'b', 'c'];

describe("Profiles' dash rows", () => {
  it('stay the seats through a replay: as many at every hand as at rest', () => {
    const joined: Record<string, number> = { a: 0, b: 1, c: 2, x: 1, y: 3 };
    const rowsAt = (h: number) => {
      const withHands = Object.keys(joined).filter(m => joined[m] <= h);
      const pending = Object.keys(joined).filter(m => joined[m] > h);
      return withHands.filter(m => SEATED.includes(m)).length + dashRows([], pending, SEATED, false).length;
    };
    for (const h of [0, 1, 2, 3]) expect(rowsAt(h), `hand ${h}`).toBe(SEATED.length);
  });

  it('leave out a model not seated by default, keep everyone waiting once each with All models, and make every model waiting a row without a lineup', () => {
    const cases: [string[], string[], string[] | undefined, boolean, string[]][] = [
      [[], ['b', 'x', 'y'], SEATED, false, ['b']],
      [['c'], ['c', 'x'], SEATED, true, ['c', 'x']],
      [[], ['x', 'y'], undefined, false, ['x', 'y']],
    ];
    for (const [noHands, pending, seated, all, rows] of cases) expect(dashRows(noHands, pending, seated, all)).toEqual(rows);
  });
});

const model = (name: string, figures: Partial<ModelStats>): ModelStats => ({ ...noHandsRow(name), ...figures });
const names = (ms: ModelStats[]) => ms.map(m => m.name);

describe("Profiles' groups of rows", () => {
  const MODELS = [model('a', { bb100: 1 }), model('x', { bb100: 9 }), model('b', { bb100: 5 })];

  it('hold the seated models, count the others, and list those only with All models', () => {
    const seated = profileRows(MODELS, SEATED, [], FIRST_VIEW);
    expect([names(seated.atTable), seated.noHands, seated.elsewhere, seated.notSeated]).toEqual([['b', 'a'], ['c'], [], []]);
    const all = profileRows(MODELS, SEATED, [], { ...FIRST_VIEW, everyone: true });
    expect([names(all.atTable), names(all.elsewhere)]).toEqual([['b', 'a'], ['x']]);
    expect(all.notSeated.length + all.elsewhere.length).toBe(seated.more);
  });

  it('are one table with nothing more to show when no lineup is known', () => {
    const rows = profileRows(MODELS, undefined, [], FIRST_VIEW);
    expect([names(rows.atTable), rows.elsewhere, rows.more]).toEqual([['x', 'b', 'a'], [], 0]);
    expect(rows.notSeated.length).toBeGreaterThan(0);
  });
});

describe("Profiles' figures", () => {
  const VPIP = CARD_COLUMNS.filter(c => c.key === 'vpip');
  const figures = (values: (number | null)[]) => rankedFigures(values.map((vpip, i) => model(`m${i}`, { vpip })), VPIP, { key: 'vpip', desc: true }).map(([f]) => [f.text, f.shade, f.extreme]);

  it('are shaded from the first to the last that counts, name the highest and the lowest, and leave a missing one plain', () => {
    expect(figures([0.6, 0.4, 0.2, null])).toEqual([
      ['60%', 'color-mix(in srgb, var(--color-accent) 20.0%, transparent)', 'highest'],
      ['40%', 'color-mix(in srgb, var(--color-accent) 11.5%, transparent)', undefined],
      ['20%', 'color-mix(in srgb, var(--color-accent) 3.0%, transparent)', 'lowest'],
      ['—', undefined, undefined],
    ]);
  });

  it('name no highest or lowest where all read the same or only one counts', () => {
    expect(figures([0.401, 0.399]).map(f => f[2])).toEqual([undefined, undefined]);
    expect(figures([0.4, null]).map(f => f[2])).toEqual([undefined, undefined]);
  });
});
