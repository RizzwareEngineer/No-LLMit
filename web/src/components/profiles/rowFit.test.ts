import { describe, expect, it } from 'vitest';
import { TYPE } from '@/lib/type';
import { type PhoneRow, cardRowHeight, cardTextSize, columnAir, phoneRowHeight } from './rowFit';

describe('the height of a row in the opened Profiles card', () => {
  it.each([
    ['few models stop at the tallest row', 600, 6, 52],
    ['nine models share the room, down to a tenth of a pixel', 430, 9, 47.7],
    ['twenty models in a card with room for them', 700, 20, 35],
    ['many models stop at the lowest row and the card scrolls', 400, 20, 26],
    ['a very low card', -30, 9, 26],
  ])('%s', (_, room, rows, height) => {
    expect(cardRowHeight(room, rows)).toBe(height);
  });
});

describe('the text of the opened Profiles card', () => {
  const widths = { room: 1200, table: 900, columns: 13, air: 0, lead: false };

  it('is large only where the rows are tall and the table still fits the card in large text', () => {
    expect(cardTextSize(52, widths)).toBe(TYPE.lead);
    expect(cardTextSize(49, widths)).toBe(TYPE.body);
    expect(cardTextSize(52, { ...widths, table: 1060 })).toBe(TYPE.body);
  });

  it('stays large until the rows are clearly lower or the table no longer fits', () => {
    const large = { ...widths, lead: true, table: 1060 };
    expect(cardTextSize(47, large)).toBe(TYPE.lead);
    expect(cardTextSize(45, large)).toBe(TYPE.body);
    expect(cardTextSize(52, { ...large, table: 1199 })).toBe(TYPE.body);
  });
});

describe('the air between the columns of the opened Profiles card', () => {
  const widths = { room: 1200, table: 940, columns: 13, air: 0, lead: false };

  it('shares out the width that the table leaves, and is none where the table is wider than the card', () => {
    expect(columnAir(widths)).toBe(20);
    expect(columnAir({ ...widths, table: 1300 })).toBe(0);
  });

  it('gives way at once, and grows only by more than half a pixel', () => {
    expect(columnAir({ ...widths, air: 20.1 })).toBe(20);
    expect(columnAir({ ...widths, air: 19.6 })).toBe(19.6);
    expect(columnAir({ ...widths, air: 19.4 })).toBe(20);
  });
});

describe('the height of a row on the phone', () => {
  const model: PhoneRow = { model: true, above: 0, height: 40 };
  const models = (n: number) => Array<PhoneRow>(n).fill(model);

  it('fills the card with whole rows where there are more models than fit', () => {
    expect(phoneRowHeight(420, models(20))).toBe(42);
    expect(phoneRowHeight(439, models(20))).toBe(43.9);
  });

  it('stops at the tallest row where the card has more room than rows', () => {
    expect(phoneRowHeight(420, models(6))).toBe(48);
    expect(phoneRowHeight(252, models(6))).toBe(42);
  });

  it('takes the room of headings and gaps off first, as far as they are in view', () => {
    const heading: PhoneRow = { model: false, above: 2, height: 38 };
    expect(phoneRowHeight(440, [...models(5), heading, ...models(20)])).toBe(40);
    expect(phoneRowHeight(400, [...models(10), heading, ...models(5)])).toBe(40);
    expect(phoneRowHeight(205, [model, { ...model, above: 1 }, model, model, model, model])).toBe(40.8);
  });

  it('is the whole card where not even one row fits', () => {
    expect(phoneRowHeight(30, models(9))).toBe(30);
  });
});
