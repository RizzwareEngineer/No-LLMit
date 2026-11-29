// ?tables=1&stacks=1 (a draft): a stack or a bet drawn as chips, no numbers. The Lodge Card Club's own chips (Round
// Rock; the owner's room), in dollars (the table's chips are dollars), one column per denomination, the highest value on
// the left.

// Where a colour comes from: 'photo' sampled from the Lodge's own photos, 'catalogue' a chip catalogue's description
// (chipguide.themogh.org, Lodge Poker Club) drawn in a standard hue, 'inferred' neither (the nearest reading, to replace
// once a photo is sampled).
export type Source = 'photo' | 'catalogue' | 'inferred';
// One chip: `base` its body, `insert` its edge inserts (`inserts` of them round the edge, each showing on the side band
// and onto the face), `inlay` the round label in its middle; `diameter` in mm (39 the standard chip; the Lodge's yellow
// and pink are "slightly larger than the rest", 43 the common larger size).
export type Denom = {
  value: number; base: string; insert: string; inlay: string; inserts: number; diameter: number;
  source: { base: Source; insert: Source; inlay: Source };
};
const C: Source = 'catalogue', I: Source = 'inferred';
// The Lodge's chips, highest first: ONE table (the glyph, the bets and the pot draw from it; the checks read it).
// The Lodge's page (Nov 2022) says a new set replaced the $25, $100, $500, $1,000 and $5,000 with "brighter colors";
// the catalogue's $25 and $100 are the earlier set's. Purple $500, yellow $1,000 and pink $5,000 are the photos' names
// and the owner's memory, not read off a chip.
export const CHIPS: readonly Denom[] = [
  { value: 5000, base: '#ec5fa0', insert: '#9e2463', inlay: '#fbe3ef', inserts: 4, diameter: 43, source: { base: I, insert: I, inlay: I } },
  { value: 1000, base: '#f5c518', insert: '#a87a00', inlay: '#fff6d1', inserts: 4, diameter: 43, source: { base: I, insert: I, inlay: I } },
  { value: 500, base: '#7440b0', insert: '#3e1d6a', inlay: '#e7dcf5', inserts: 4, diameter: 39, source: { base: I, insert: I, inlay: I } },
  { value: 100, base: '#1d1d1f', insert: '#8e8e93', inlay: '#e9e9ea', inserts: 4, diameter: 39, source: { base: C, insert: C, inlay: I } },
  { value: 25, base: '#16883e', insert: '#0b4a22', inlay: '#e3f1e7', inserts: 4, diameter: 39, source: { base: C, insert: C, inlay: I } },
  { value: 5, base: '#d02a2a', insert: '#6e1016', inlay: '#f7e1e1', inserts: 4, diameter: 39, source: { base: C, insert: C, inlay: I } },
  { value: 1, base: '#2463c9', insert: '#0f2f6e', inlay: '#e2ebf8', inserts: 4, diameter: 39, source: { base: C, insert: C, inlay: I } },
];
export const DENOMS = CHIPS;

// shortcut: a column is at most CAP chips (the room under a far seat's logo); an amount over what CAP-high columns hold
// draws as that amount, its top column marked as capped. Under the $5,000s the most the fewest chips leave is $4,999
// (4 x $1,000, 1 x $500, 4 x $100, 3 x $25, 4 x $5, 4 x $1: 20 chips, every lower column under 5 high), so the cap
// binds only the $5,000 column and the most drawn is CAP x $5,000 + $4,999 = $54,999 (30 chips, seven columns).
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
