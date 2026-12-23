import type { Column } from '@/components/profiles/columns';
import type { TableView } from '@/components/profiles/view';
import { type ProfileSort, sortProfiles } from '@/lib/sorting';
import { type ModelStats, rosterGroups } from '@/lib/stats';

export function dashRows(noHands: string[], pending: string[], seated: string[] | undefined, all: boolean): string[] {
  return [...new Set([...noHands, ...pending])].filter(name => all || !seated || seated.includes(name));
}

export type ProfileRows = { atTable: ModelStats[]; noHands: string[]; elsewhere: ModelStats[]; notSeated: string[]; more: number };
export function profileRows(models: ModelStats[], seated: string[] | undefined, pending: string[], { sort, everyone }: Pick<TableView, 'sort' | 'everyone'>): ProfileRows {
  const sorted = sortProfiles(models, sort), groups = rosterGroups(models, seated);
  const elsewhere = seated ? sorted.filter(m => !seated.includes(m.name)) : [];
  const notSeated = groups.unseated.filter(name => !pending.includes(name));
  return {
    atTable: seated ? sorted.filter(m => seated.includes(m.name)) : sorted,
    noHands: dashRows(groups.noHands, pending, seated, everyone),
    elsewhere: everyone ? elsewhere : [],
    notSeated: everyone || !seated ? notSeated : [],
    more: seated ? elsewhere.length + notSeated.length : 0,
  };
}

export type Figure = { column: Column; text: string; shade?: string; extreme?: 'highest' | 'lowest' };

function extremesOf(rows: ModelStats[], { key, text }: Column) {
  const counted = rows.filter(m => m[key] !== null).sort((a, b) => a[key]! - b[key]!);
  if (counted.length < 2) return null;
  const lowest = text(counted[0]), highest = text(counted.at(-1)!);
  return lowest === highest ? null : { lowest, highest };
}

export function rankedFigures(rows: ModelStats[], columns: Column[], sort: ProfileSort): Figure[][] {
  const counted = rows.filter(m => m[sort.key] !== null).length;
  const extremes = new Map(columns.filter(c => c.extremes).map(c => [c, extremesOf(rows, c)]));
  return rows.map((m, rank) => columns.map(column => {
    const text = column.text(m);
    if (m[column.key] === null) return { column, text };
    const ends = extremes.get(column);
    return {
      column,
      text,
      shade: column.key === sort.key ? `rgba(35, 131, 226, ${(0.2 - (0.17 * rank) / Math.max(1, counted - 1)).toFixed(3)})` : undefined,
      extreme: text === ends?.highest ? 'highest' : text === ends?.lowest ? 'lowest' : undefined,
    };
  }));
}

export const plainFigures = (m: ModelStats, columns: Column[]): Figure[] => columns.map(column => ({ column, text: column.text(m) }));
