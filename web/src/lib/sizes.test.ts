import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { DECK } from './phoneTable';
import { CARD_CLASS, CARD_SIZES, HOLE_CARD, PHONE_CARD, SEAT, SEAT_CELL_CLASS, SEAT_ROW_CLASS, TABLE_H, TABLE_W } from './sizes';
import { CARD_CLASS as SWITCH_CARD_CLASS, CARD_SIZES as SWITCH_CARD_SIZES } from './tableSwitches';

const source = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8');
const spacing = (px: number) => (px % 4 === 0 ? String(px / 4) : `[${px}px]`);
const tailwindBox = (size: { w: number; h: number }) => `w-${spacing(size.w)} h-${spacing(size.h)}`;

describe('the locked sizes', () => {
  it('are a 200x128 seat, a 1000px table, a 40x56 hole card and a 28x40 phone card', () => {
    expect(SEAT).toEqual({ w: 200, h: 128 });
    expect(TABLE_W).toBe(1000);
    expect(HOLE_CARD).toEqual({ w: 40, h: 56 });
    expect(PHONE_CARD).toEqual({ w: 28, h: 40 });
  });

  it('make the table five seats across and four seats down inside its frame', () => {
    expect(TABLE_W).toBe(5 * SEAT.w);
    expect(TABLE_H).toBe(4 * SEAT.h + 2);
  });

  it("keep the card's 0.7 ratio on both cards", () => {
    for (const c of [HOLE_CARD, PHONE_CARD]) expect(c.w / c.h).toBeCloseTo(0.7, 1);
  });
});

describe('the layout derives from the sizes module', () => {
  it('draws the seat cells with the Tailwind class the seat size builds', () => {
    expect(SEAT_CELL_CLASS).toBe(`w-[${SEAT.w}px] h-[${SEAT.h}px]`);
    expect(SEAT_ROW_CLASS).toBe(`h-[${SEAT.h}px]`);
  });

  it('draws the cards with the Tailwind classes the card sizes build, phone then desktop', () => {
    expect(CARD_SIZES).toEqual([PHONE_CARD, HOLE_CARD]);
    expect(CARD_CLASS).toEqual(CARD_SIZES.map(tailwindBox));
  });

  it("hands lib/tableSwitches' card sizes and classes over as the sizes module's own", () => {
    expect(SWITCH_CARD_SIZES).toBe(CARD_SIZES);
    expect(SWITCH_CARD_CLASS).toBe(CARD_CLASS);
  });

  it("sizes the phone table's deck as the phone card", () => {
    expect({ w: DECK.w, h: DECK.h }).toEqual(PHONE_CARD);
  });

  it('sizes draft A\'s desktop cards on a phone in globals.css as the hole card', () => {
    expect(source('../app/globals.css')).toContain(`[data-a-table] [data-felt-cards] [role=img] { width: ${HOLE_CARD.w}px; height: ${HOLE_CARD.h}px; }`);
  });

  it('builds the components from the sizes module', () => {
    expect(source('../components/PokerTable.tsx')).toContain('className={SEAT_CELL_CLASS}');
    expect(source('../components/PokerTable.tsx')).toContain('const tableWidth = numCols * SEAT.w;');
    expect(source('../components/TableMotion.tsx')).toContain('${CARD_CLASS[0]}');
    expect(source('../components/TablesOverview.tsx')).toContain("import { TABLE_H, TABLE_W } from '@/lib/sizes';");
    expect(source('../app/page.tsx')).toContain('TABLE_W / grid.tw');
  });
});
