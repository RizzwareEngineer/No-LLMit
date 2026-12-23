import { signedBrief } from '@/lib/format';
import { DASH, type ModelStats, type ProfileKey, pct } from '@/lib/stats';

export type Column = { key: ProfileKey; label: string; text: (m: ModelStats) => string; tile?: boolean; extremes?: boolean };
export type ColumnGroup = { label: string; columns: Column[] };

export const missPct = (m: ModelStats) => (m.miss_rate === null ? DASH : `${(m.miss_rate * 100).toFixed(1)}%`);

export const CARD_GROUPS: ColumnGroup[] = [
  {
    label: 'Results',
    columns: [
      { key: 'hands', tile: true, label: 'Hands', text: m => m.hands.toLocaleString('en-US') },
      { key: 'bb100', label: 'bb/100', text: m => signedBrief(m.bb100) },
      { key: 'aiev_bb100', label: 'All-in EV', text: m => (m.aiev_bb100 === null ? DASH : signedBrief(m.aiev_bb100)) },
    ],
  },
  {
    label: 'Preflop',
    columns: [
      { key: 'vpip', tile: true, extremes: true, label: 'VPIP', text: m => pct(m.vpip) },
      { key: 'pfr', tile: true, extremes: true, label: 'PFR', text: m => pct(m.pfr) },
      { key: 'three_bet', label: '3-bet', text: m => pct(m.three_bet) },
    ],
  },
  {
    label: 'Postflop',
    columns: [
      { key: 'af', tile: true, extremes: true, label: 'AF', text: m => m.af?.toFixed(1) ?? DASH },
      { key: 'cbet', label: 'C-bet', text: m => pct(m.cbet) },
      { key: 'fold_to_cbet', label: 'Fold to c-bet', text: m => pct(m.fold_to_cbet) },
      { key: 'wtsd', label: 'WTSD', text: m => pct(m.wtsd) },
      { key: 'wsd', label: 'W$SD', text: m => pct(m.wsd) },
    ],
  },
  {
    label: 'Mistakes',
    columns: [
      { key: 'fold_when_check_free', label: 'Fold when check free', text: m => pct(m.fold_when_check_free) },
      { key: 'miss_rate', label: 'Misses', text: missPct },
    ],
  },
];
export const CARD_COLUMNS = CARD_GROUPS.flatMap(g => g.columns);
export const TILE_COLUMNS = CARD_COLUMNS.filter(c => c.tile).map(c => ({ ...c, extremes: false }));
