import { useEffect, useState } from 'react';
import { type MatchupRow, isStep, nextPlace } from '@/components/matchups/matchups';

export type Spot = { row: string | null; col: string; at: DOMRect; host: HTMLElement };

const cellAt = (target: EventTarget | null) => (target instanceof Element ? target.closest<HTMLTableCellElement>('td[data-cell], th[scope=col]') : null);
const tableOf = (cell: Element) => cell.closest('table')!;

export function useHover(rows: MatchupRow[]) {
  const [spot, setSpot] = useState<Spot | null>(null), hide = () => setSpot(null);
  useEffect(() => {
    if (!spot) return;
    const away = () => setSpot(null);
    addEventListener('scroll', away, true);
    return () => removeEventListener('scroll', away, true);
  }, [spot]);
  const show = (el: HTMLTableCellElement) => {
    const col = rows[el.cellIndex - 1].name, row = el.tagName === 'TD' ? rows[(el.parentElement as HTMLTableRowElement).sectionRowIndex].name : null;
    if (row !== col && (spot?.row !== row || spot.col !== col)) setSpot({ row, col, at: el.getBoundingClientRect(), host: el.closest<HTMLElement>('.card-chrome')! });
  };
  const pointer = {
    onMouseMove: (e: React.MouseEvent) => {
      const el = cellAt(e.target);
      if (el && !el.closest('[data-still]')) show(el);
    },
  };
  const keys = {
    onFocus: (e: React.FocusEvent) => { const el = cellAt(e.target); if (el) show(el); },
    onBlur: (e: React.FocusEvent) => { if (!cellAt(e.relatedTarget)) hide(); },
    onKeyDown: (e: React.KeyboardEvent) => {
      const el = cellAt(e.target);
      if (!el || !isStep(e.key)) return;
      e.preventDefault();
      const to = nextPlace(e.key, (el.parentElement as HTMLTableRowElement).sectionRowIndex, el.cellIndex - 1, rows.length);
      if (to) tableOf(el).tBodies[0].rows[to.row].cells[to.col + 1].focus();
    },
  };
  return { spot, hide, pointer, keys };
}
