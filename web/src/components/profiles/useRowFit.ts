import { useLayoutEffect, useRef } from 'react';
import { type CardWidths, cardRowHeight, cardTextSize, columnAir, phoneRowHeight } from '@/components/profiles/rowFit';
import { isPhone } from '@/lib/layout';
import { TYPE } from '@/lib/type';

const MAX_REPEATS = 4;
const px = (el: Element, property: 'height' | 'marginTop' | 'width') => parseFloat(getComputedStyle(el)[property]);
const sum = (figures: number[]) => figures.reduce((a, b) => a + b, 0);
const modelRows = (table: HTMLTableElement) => [...table.querySelectorAll('tr.card-row')];

type Parts = { table: HTMLTableElement; scroller: HTMLElement; card: HTMLElement; box: Element };
function partsOf(table: HTMLTableElement): Parts | null {
  const scroller = table.closest<HTMLElement>('.panel-scroll'), card = scroller?.parentElement;
  const box = isPhone() ? card?.parentElement : card?.offsetParent;
  return scroller && card && box ? { table, scroller, card, box } : null;
}

function write(card: HTMLElement, sizes: Record<string, number>) {
  const changed = Object.entries(sizes).filter(([name, size]) => (card.style.getPropertyValue(name) || '0px') !== `${size}px`);
  for (const [name, size] of changed) card.style.setProperty(name, `${size}px`);
  return changed.length > 0;
}

function phoneRoom(table: HTMLTableElement) {
  const wrap = table.parentElement!, head = table.tHead!.getBoundingClientRect();
  return Math.floor((Math.min(wrap.clientHeight, wrap.getBoundingClientRect().height) - head.height) * 2) / 2;
}
function phoneRows(table: HTMLTableElement) {
  const rows = [...table.tBodies].flatMap(body => [...body.rows]), boxes = rows.map(row => row.getBoundingClientRect());
  return rows.map((row, i) => ({ model: row.classList.contains('card-row'), above: i ? Math.max(0, boxes[i].top - boxes[i - 1].bottom) : 0, height: boxes[i].height }));
}

function roomForRows({ table, scroller, card, box }: Parts) {
  const body = table.closest('[data-prof-body]')!;
  const spare = px(body, 'height') - sum([...body.children].map(part => px(part, 'height') + px(part, 'marginTop')));
  const others = Math.max(scroller.scrollHeight, scroller.clientHeight) - spare - sum(modelRows(table).map(row => px(row, 'height')));
  return box.clientHeight - (card.offsetHeight - scroller.clientHeight) - others;
}
function widthsOf({ table, scroller, card }: Parts): CardWidths {
  const columns = table.tHead!.rows[1].cells.length - 1, air = parseFloat(card.style.getPropertyValue('--col-pad')) || 0;
  table.style.width = 'max-content';
  const width = px(table, 'width');
  table.style.removeProperty('width');
  return { room: scroller.clientWidth, table: width - air * columns, columns, air, lead: card.style.getPropertyValue('--card-fs') === `${TYPE.lead}px` };
}

function fitRows(parts: Parts) {
  const rows = modelRows(parts.table).length;
  if (!rows) return false;
  if (isPhone()) {
    write(parts.card, { '--phone-row': phoneRowHeight(phoneRoom(parts.table), phoneRows(parts.table)) });
    return false;
  }
  const row = cardRowHeight(roomForRows(parts), rows), widths = widthsOf(parts);
  return write(parts.card, { '--card-row': row, '--card-fs': cardTextSize(row, widths), '--col-pad': columnAir(widths) });
}

function keepRowsFitted(table: HTMLTableElement) {
  let parts: Parts | null = null, repeats = 0, next = 0;
  const fitAgain = () => {
    if (!parts) return;
    if (!fitRows(parts)) repeats = 0;
    else if (repeats++ < MAX_REPEATS) next = requestAnimationFrame(fitAgain);
  };
  const fit = () => {
    const watched = parts?.box;
    parts = partsOf(table);
    fitAgain();
    if (parts?.box === watched) return;
    if (watched) sizes.unobserve(watched);
    if (parts) sizes.observe(parts.box);
  };
  const sizes = new ResizeObserver(changes => (changes.some(c => c.target === table) ? fit() : fitAgain()));
  sizes.observe(table);
  return { fit, stop: () => { sizes.disconnect(); cancelAnimationFrame(next); } };
}

export function useRowFit(table: React.RefObject<HTMLTableElement | null>, opened: boolean) {
  const kept = useRef<ReturnType<typeof keepRowsFitted> | null>(null);
  useLayoutEffect(() => {
    if (!opened || !table.current) return;
    kept.current = keepRowsFitted(table.current);
    return () => { kept.current?.stop(); kept.current = null; };
  }, [table, opened]);
  useLayoutEffect(() => kept.current?.fit());
}
