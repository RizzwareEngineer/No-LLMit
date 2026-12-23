import { useLayoutEffect, useState } from 'react';
import { logoSize } from './EndLabels';
import type { Size } from './frame';
import type { Drawn } from './glide';
import { wholeNumber } from './units';

const GAPS = 16;
export const digitsAs = (text: string) => text.replace(/\d/g, '8');
let pen: CanvasRenderingContext2D | null = null;

export function useFont(el: React.RefObject<HTMLElement | null>) {
  const [font, setFont] = useState({ family: 'sans-serif', loaded: false });
  useLayoutEffect(() => {
    const read = () => { if (el.current) setFont({ family: getComputedStyle(el.current).fontFamily, loaded: document.fonts.status === 'loaded' }); };
    read();
    document.fonts.ready.then(read);
  }, [el]);
  return font.family;
}

export function widestLabel(lines: Drawn[], { text, unit }: Size, family: string) {
  pen ??= document.createElement('canvas').getContext('2d')!;
  pen.font = `500 ${text}px ${family}`;
  const width = (t: string) => pen!.measureText(t).width;
  const fixed = width(digitsAs(String(lines.length))) + logoSize(unit) + GAPS;
  return Math.max(0, ...lines.map(({ name, line }) => fixed + width(name) + width(digitsAs(wholeNumber(line.at(-1)![1])))));
}
