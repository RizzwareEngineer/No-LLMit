import { useLayoutEffect, useState } from 'react';
import type { CardRoom } from '@/components/matchups/size';
import { tileFigures } from '@/lib/matrixFit';
import { TYPE } from '@/lib/type';

type Ref = React.RefObject<HTMLElement | null>;
const NAME_PAD = 4;

function whileSized(el: HTMLElement, read: () => void) {
  read();
  const sizes = new ResizeObserver(read);
  sizes.observe(el);
  addEventListener('resize', read);
  return () => { sizes.disconnect(); removeEventListener('resize', read); };
}
const firstCell = (matrix: HTMLElement) => matrix.querySelector<HTMLElement>('td[data-cell]')!;

export function useCellWidth(matrix: Ref, models: number, opened: boolean) {
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const el = matrix.current!;
    return whileSized(el, () => setWidth(firstCell(el).offsetWidth + 1));
  }, [matrix, models, opened]);
  return width;
}

export function useTileFigures(matrix: Ref, models: number, tile: boolean, tell: (fit: boolean) => void) {
  const [fit, setFit] = useState(false);
  useLayoutEffect(() => {
    if (!tile) return;
    const el = matrix.current!;
    return whileSized(el, () => {
      const cell: HTMLElement & { currentCSSZoom?: number } = firstCell(el), zoom = cell.currentCSSZoom ?? 1;
      const { height, lineHeight } = getComputedStyle(cell);
      const fits = tileFigures({ cellW: cell.offsetWidth * zoom, cellH: Math.round(parseFloat(height)) * zoom, px: TYPE.body * zoom, line: (parseFloat(lineHeight) || TYPE.body * 1.5) * zoom });
      setFit(fits);
      tell(fits);
    });
  }, [matrix, models, tile, tell]);
  return fit;
}

const sameRoom = (a: CardRoom, b: CardRoom) => a.width === b.width && a.height === b.height && a.names === b.names && a.namesText === b.namesText;
export function useCardRoom(frame: Ref, opened: boolean, models: string) {
  const [room, setRoom] = useState<CardRoom | null>(null);
  useLayoutEffect(() => {
    const card = opened ? frame.current?.closest<HTMLElement>('.panel-scroll') : null;
    if (!card) return;
    const names = [...frame.current!.querySelectorAll<HTMLElement>('[data-row-name] > [translate=no]')];
    const read = () => {
      const next = {
        width: card.clientWidth, height: card.clientHeight - 1,
        names: Math.max(...names.map(name => name.scrollWidth)) + NAME_PAD, namesText: parseFloat(getComputedStyle(names[0]).fontSize) || TYPE.body,
      };
      setRoom(was => (was && sameRoom(was, next) ? was : next));
    };
    read();
    const sizes = new ResizeObserver(read);
    for (const el of [card, ...names]) sizes.observe(el);
    document.fonts?.ready.then(read);
    return () => sizes.disconnect();
  }, [frame, opened, models]);
  return opened ? room : null;
}
