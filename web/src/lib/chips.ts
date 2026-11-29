// ?tables=1&stacks=1 (a draft): a stack or a bet drawn as chips, no numbers. Real denominations in dollars (the table's
// chips are dollars), each its own colour, one column per denomination, the highest value on the left.

export type Denom = { value: number; face: string; side: string; rim: string };
// Highest first. `face` the chip's top, `side` its edge band, `rim` its outline: black's is light so it keeps an edge on
// anything dark behind it; the rest are outlined dark so yellow and pink keep theirs on the white seat.
export const DENOMS: readonly Denom[] = [
  { value: 5000, face: '#ec6fa8', side: '#c24d84', rim: '#37352f' },
  { value: 1000, face: '#f4c724', side: '#c89c0c', rim: '#37352f' },
  { value: 100, face: '#26262a', side: '#0e0e10', rim: '#b9b9b9' },
  { value: 25, face: '#1f9a4a', side: '#14703a', rim: '#37352f' },
  { value: 5, face: '#d8312c', side: '#a51f1c', rim: '#37352f' },
  { value: 1, face: '#2f6fd6', side: '#1f50a3', rim: '#37352f' },
];

// shortcut: a column is at most CAP chips (the room under a far seat's logo); an amount over what CAP-high columns hold
// ($54,999) draws as that amount, its top column marked as capped.
export const CAP = 10;
export const MAX_DRAWN = CAP * DENOMS[0].value + DENOMS[0].value - 1;

export type Column = { denom: Denom; n: number };
// The fewest chips for `amount` (greedy: each denomination divides the next one up, so greedy is the fewest), one
// column per denomination present, highest first. Over MAX_DRAWN: MAX_DRAWN's columns, `capped`. So the value drawn
// never falls as the amount grows.
export function chipColumns(amount: number): { cols: Column[]; capped: boolean } {
  const capped = amount > MAX_DRAWN;
  let left = Math.max(0, Math.floor(capped ? MAX_DRAWN : amount));
  const cols: Column[] = [];
  for (const denom of DENOMS) {
    const n = Math.floor(left / denom.value);
    if (n > 0) cols.push({ denom, n });
    left -= n * denom.value;
  }
  return { cols, capped };
}
// The value the columns draw.
export const drawnValue = (cols: Column[]) => cols.reduce((a, c) => a + c.n * c.denom.value, 0);
