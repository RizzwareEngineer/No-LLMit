// A stack, a bet or the pot drawn as chips: the Lodge Card Club's own chips (Round Rock; the owner's room), in dollars
// (the table's chips are dollars), one column per denomination, the highest value on the left.

// Where a colour comes from: 'photo' sampled from the Lodge's own photos (thelodgepokerclub.com/new-chips, Nov 2022: the
// new set, the value printed on each chip and read; the photos are lit blue, so these may be slightly cool), 'catalogue'
// a chip catalogue's description (chipguide.themogh.org, Lodge Poker Club) drawn in a standard hue (the old set's $1 and
// $5, still in play, are not in the photos), 'owner' the owner's memory, no source seen.
export type Source = 'photo' | 'catalogue' | 'owner';
// One chip of the new set's design (every chip the same): its `base` colour with a camera-aperture swirl of ARMS curved
// arms in its `pattern` colour, a black round inlay (INLAY) in the middle with the value in white, small white spades
// between the arms; on its edge, alternating bands of the base and the pattern colour. `diameter` in mm: 39 the standard
// chip; $1,000 to $25,000 are the Lodge's large size (43, the common larger size).
export type Denom = { value: number; base: string; pattern: string; diameter: number; source: { base: Source; pattern: Source } };
export const INLAY = '#161f25';
export const ARMS = 6;
const P = { base: 'photo', pattern: 'photo' } as const, C = { base: 'catalogue', pattern: 'catalogue' } as const;
// The Lodge's chips, highest first: ONE table (the glyph, the bets and the pot draw from it; the checks read it).
// $25,000: chip-forum members confirm a Lodge $25,000 exists in the large size, but no source states its colour; the
// owner remembers orange (unconfirmed). Its colours are its one line here. No $250,000: no source shows one.
export const CHIPS: readonly Denom[] = [
  { value: 25000, base: '#f08a24', pattern: '#b85a0c', diameter: 43, source: { base: 'owner', pattern: 'owner' } },
  { value: 5000, base: '#f79ec0', pattern: '#f9516a', diameter: 43, source: P },
  { value: 1000, base: '#e2c673', pattern: '#f2b055', diameter: 43, source: P },
  { value: 500, base: '#6e3681', pattern: '#2e2753', diameter: 39, source: P },
  { value: 100, base: '#162127', pattern: '#345d6d', diameter: 39, source: P },
  { value: 25, base: '#16b378', pattern: '#6db392', diameter: 39, source: P },
  { value: 5, base: '#d02a2a', pattern: '#6e1016', diameter: 39, source: C },
  { value: 1, base: '#2463c9', pattern: '#0f2f6e', diameter: 39, source: C },
];
export const DENOMS = CHIPS;

// shortcut: a column is at most CAP chips (the room under a far seat's logo); an amount over what CAP-high columns hold
// draws as that amount, its top column marked as capped. Under the $25,000s the most the fewest chips leave is $24,999
// (4 x $5,000, 4 x $1,000, 1 x $500, 4 x $100, 3 x $25, 4 x $5, 4 x $1: 24 chips, every lower column under 5 high), so
// the cap binds only the $25,000 column and the most drawn is CAP x $25,000 + $24,999 = $274,999 (34 chips, eight
// columns). The deepest table (1000 bb at 100/200, $200,000: 8 x $25,000) is under it; only a stack over $274,999 (the
// shells' up to twice their depth) is capped.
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

export const R0 = 7, T = 3, PITCH = 10, SW = 0.8, MAX_W = 74;
export const radius = (d: Denom) => (R0 * d.diameter) / 39;
export function columnsLayout(cols: Column[], tall: number) {
  const rs = cols.length ? cols.map(c => radius(c.denom)) : [R0];
  const ry = Math.max(...rs) / 2, last = rs.length - 1;
  const pitch = last > 0 ? Math.min(PITCH, (MAX_W - 2 - rs[0] - rs[last]) / last) : PITCH;
  const cx = rs.map((_, k) => 1 + rs[0] + k * pitch);
  const w = Math.max(...cx.map((x, k) => x + rs[k])) + 1, h = Math.max(1, tall) * T + 2 * ry + 2;
  return { cx, rs, w, h, base: h - T - ry - 1 };
}

export function splitTall(cols: Column[], maxTall: number): Column[] {
  const most = Math.max(1, Math.floor(maxTall));
  return cols.flatMap(c => {
    const parts = Math.ceil(c.n / most), each = Math.floor(c.n / parts), extra = c.n % parts;
    return Array.from({ length: parts }, (_, i) => ({ denom: c.denom, n: each + (i < extra ? 1 : 0) }));
  });
}

export const tallIn = (room: number) => Math.floor((room - 2 - Math.max(...DENOMS.map(radius))) / T);

export const SEAT_GLYPH = { room: 30, gap: 6, right: 188 } as const;

export const FELT_ROOM = 28;

export function roomColumns(amount: number, room: number) {
  const { cols, capped } = chipColumns(amount);
  const split = splitTall(cols, tallIn(room));
  return { cols: split, capped, ...columnsLayout(split, Math.max(0, ...split.map(c => c.n))) };
}

export function seatGlyphAt(textW: number, glyph: { w: number; h: number }) {
  const left = Math.ceil(textW) + SEAT_GLYPH.gap;
  return { left, top: 0, fits: glyph.h <= SEAT_GLYPH.room };
}

export function betRowWidth(chipsW: number, texts: readonly string[], textW: (t: string) => number, gap = 6) {
  return chipsW + gap + Math.max(...texts.map(textW));
}

export const topChip = (amount: number) => DENOMS.find(d => d.value <= amount)?.value ?? 0;
