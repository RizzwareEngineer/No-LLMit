import { type Transition, motion } from 'motion/react';
import { CARD_COLUMNS, type Column, TILE_COLUMNS } from '@/components/profiles/columns';

export type Look = { columns: Column[]; head: string; headRow: string; row: string; cell: string; figure: string; pin: string; name: string; nameFit: string; shortens: boolean };

const TILE_CELL = 'px-s1 @sm:px-s2', TILE_ROW = 'h-(--mini-row) text-body';
export const TILE: Look = {
  columns: TILE_COLUMNS,
  head: `${TILE_CELL} py-0`,
  headRow: TILE_ROW,
  row: TILE_ROW,
  cell: TILE_CELL,
  figure: '',
  pin: '',
  name: 'font-semibold',
  nameFit: '@max-2xs:sr-only max-w-[calc(var(--block-w)-var(--spacing-s3)-var(--mu-col)-16rem)]',
  shortens: false,
};

const CARD_CELL = 'px-s2 md:px-s1', PIN = 'max-md:sticky max-md:left-0 max-md:bg-white';
export const CARD: Look = {
  columns: CARD_COLUMNS,
  head: `${CARD_CELL} py-s2`,
  headRow: '',
  row: 'card-row h-[var(--phone-row,40px)] md:h-[var(--card-row,40px)]',
  cell: CARD_CELL,
  figure: 'md:pl-[calc(var(--spacing-s1)+var(--col-pad,0px))]',
  pin: PIN,
  name: `${PIN} max-md:z-[1] font-bold md:font-semibold`,
  nameFit: '@max-md:max-w-[6.5rem]',
  shortens: true,
};
export const fadesIn = (look: Look, column: Column) => look === CARD && !column.tile;

export const SLIDE = { duration: 0.6 } as const;
export type Glide = { at: string; move: Transition };
export function Glides({ at, move, children }: Glide & { children: React.ReactNode }) {
  return <motion.span layout="position" layoutDependency={at} transition={move} className="inline-block max-w-full align-middle">{children}</motion.span>;
}
