import { END_SCREEN } from '@/components/paging/screenOrder';
import { runningTables } from '@/lib/stream';

export type BarStatus = { live: boolean; text: string };
export function barStatus(label: string, tables: readonly { off?: boolean }[], watching: number | undefined): BarStatus {
  const live = label === 'Live';
  const parts = [label];
  const running = runningTables(tables).length;
  if (live && running > 0) parts.push(`${running} ${running === 1 ? 'table' : 'tables'}`);
  if (watching !== undefined) parts.push(`${watching.toLocaleString('en-US')} watching`);
  return { live, text: parts.join(' · ') };
}

export type BarPlace = 'table' | 'stats' | 'about';
export function barPlace(screen: string): BarPlace {
  if (screen === END_SCREEN) return 'about';
  if (screen === 'stats' || screen === 'race' || screen === 'stats-table' || screen === 'pairwise') return 'stats';
  return 'table';
}
export const BAR_ITEMS: BarPlace[] = ['table', 'stats', 'about'];
