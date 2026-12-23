import { END_SCREEN, isTile } from '@/components/paging/screenOrder';
import { runningTables } from '@/lib/stream';
import { watchingText } from './status';

export type BarStatus = { live: boolean; text: string };
export function barStatus(label: string, tables: readonly { off?: boolean }[], watching: number | undefined): BarStatus {
  const live = label === 'Live';
  const parts = [label];
  const running = runningTables(tables).length;
  if (live && running > 0) parts.push(`${running} ${running === 1 ? 'table' : 'tables'}`);
  if (watching !== undefined) parts.push(watchingText(watching));
  return { live, text: parts.join(' · ') };
}

export type BarPlace = 'table' | 'stats' | 'about';
export function barPlace(screen: string): BarPlace {
  if (screen === END_SCREEN) return 'about';
  if (screen === 'stats' || isTile(screen)) return 'stats';
  return 'table';
}
export const BAR_ITEMS: BarPlace[] = ['table', 'stats', 'about'];
