import { describe, expect, it } from 'vitest';
import { TYPE } from '@/lib/type';
import { cardSize, phoneSize } from './size';

describe('the size of the opened Matchups', () => {
  const room = { width: 1296, height: 640, names: 150, namesText: TYPE.body };

  it('fills the card from the names to the totals, with larger text for six models than for twenty', () => {
    const [six, twenty] = [6, 20].map(n => cardSize(n, 6, room));
    expect([six.text, twenty.text]).toEqual([TYPE.lead, TYPE.body]);
    for (const s of [six, twenty]) expect(parseFloat(s.names) + parseFloat(s.width) + s.totals).toBeCloseTo(room.width, 6);
  });

  it('measures the names once, in whatever text they stand', () => {
    expect(cardSize(6, 6, { ...room, names: (150 * TYPE.lead) / TYPE.body, namesText: TYPE.lead })).toEqual(cardSize(6, 6, room));
  });

  it('keeps the size of a cell when models join the seated ones, until the card is measured', () => {
    expect(cardSize(18, 9, null).height).toContain('* 2)');
    expect(cardSize(6, 9, null).height).toContain('* 1)');
  });
});

describe('the text of Matchups on the phone', () => {
  it('goes down in steps with the cell, and below the smallest step by the pixel to nine', () => {
    expect([70, 45, 35, 20].map(cell => phoneSize(9, 9, cell).text)).toEqual([TYPE.body, TYPE.body, 11, 9]);
  });
});
