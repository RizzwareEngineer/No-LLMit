import { grouped, signedBrief } from '@/lib/format';
import { DASH, type ModelStats, pct } from '@/lib/stats';

export type StatKey = { [K in keyof ModelStats]-?: ModelStats[K] extends number | null ? K : never }[keyof ModelStats];
export type Column = { key: StatKey; label: string; means: string; text: (m: ModelStats) => string; tile?: boolean; extremes?: boolean; lowerIsBetter?: boolean };
type ColumnGroup = { label: string; columns: Column[] };

export const MISTAKES: ColumnGroup = {
  label: 'Mistakes',
  columns: [
    {
      key: 'fold_when_check_free', label: 'Fold when check free', lowerIsBetter: true, text: m => pct(m.fold_when_check_free),
      means: 'Share of decisions with a free check where it folded anyway. Always a mistake.',
    },
    {
      key: 'miss_rate', label: 'Misses', lowerIsBetter: true, text: m => (m.miss_rate === null ? DASH : `${(m.miss_rate * 100).toFixed(1)}%`),
      means: 'Share of decisions where its last answer was illegal or unreadable, so the engine checked or folded for it.',
    },
  ],
};

export const CARD_GROUPS: ColumnGroup[] = [
  {
    label: 'Results',
    columns: [
      { key: 'hands', label: 'Hands', tile: true, text: m => grouped(m.hands), means: 'Hands dealt to this model in the selected range.' },
      { key: 'bb100', label: 'bb/100', text: m => signedBrief(m.bb100), means: 'Big blinds won per 100 hands. Hover a value for its 95% confidence interval.' },
      {
        key: 'aiev_bb100', label: 'All-in EV', text: m => (m.aiev_bb100 === null ? DASH : signedBrief(m.aiev_bb100)),
        means: 'bb/100 with all-in pots credited at the equity each player had when the money went in, which strips out run-out luck.',
      },
    ],
  },
  {
    label: 'Preflop',
    columns: [
      {
        key: 'vpip', label: 'VPIP', tile: true, extremes: true, text: m => pct(m.vpip),
        means: 'Voluntarily put money in pot: share of hands where it called or raised preflop (posting blinds does not count).',
      },
      { key: 'pfr', label: 'PFR', tile: true, extremes: true, text: m => pct(m.pfr), means: 'Preflop raise: share of hands where it raised preflop.' },
      { key: 'three_bet', label: '3-bet', text: m => pct(m.three_bet), means: 'Share of chances to re-raise a preflop raise where it did.' },
    ],
  },
  {
    label: 'Postflop',
    columns: [
      {
        key: 'af', label: 'AF', tile: true, extremes: true, text: m => m.af?.toFixed(1) ?? DASH,
        means: 'Aggression factor: bets and raises divided by calls. 1 is balanced; above 3 is aggressive.',
      },
      { key: 'cbet', label: 'C-bet', text: m => pct(m.cbet), means: 'Continuation bet: share of flops where the preflop raiser bet when it had the chance.' },
      { key: 'fold_to_cbet', label: 'Fold to c-bet', text: m => pct(m.fold_to_cbet), means: 'Share of continuation bets faced that it folded to.' },
      { key: 'wtsd', label: 'WTSD', text: m => pct(m.wtsd), means: 'Went to showdown: share of hands that saw the flop and reached showdown.' },
      { key: 'wsd', label: 'W$SD', text: m => pct(m.wsd), means: 'Won money at showdown: share of showdowns it won.' },
    ],
  },
  MISTAKES,
];
export const CARD_COLUMNS = CARD_GROUPS.flatMap(g => g.columns);
export const TILE_COLUMNS = CARD_COLUMNS.filter(c => c.tile).map(c => ({ ...c, extremes: false }));
