const formats = new Map<string, Intl.NumberFormat>();
const format = (key: string, opts: Intl.NumberFormatOptions) => {
  let f = formats.get(key);
  if (!f) formats.set(key, (f = new Intl.NumberFormat('en-US', opts)));
  return f;
};
export const grouped = (n: number, digits = 0) =>
  format(`g${digits}`, { minimumFractionDigits: digits, maximumFractionDigits: digits }).format(Math.abs(n));

export const signed = (n: number, digits = 1) =>
  `${n > 0 ? '+' : n < 0 ? '−' : ''}${grouped(n, digits)}`;

export const roundAway = (n: number) => Math.sign(n) * Math.round(Math.abs(n));

export const signedBrief = (n: number) => signed(n, Math.abs(n) < 99.95 ? 1 : 0);

export const signedCompact = (n: number, digits = 1) =>
  `${n > 0 ? '+' : n < 0 ? '−' : ''}${format(`c${digits}`, { notation: 'compact', maximumFractionDigits: digits }).format(Math.abs(n)).toLowerCase()}`;

export const figureEms = (t: string) => [...t].reduce((w, c) => w + (c === ',' || c === '.' ? 0.29 : c === 'k' ? 0.53 : 0.62), 0);
export function fitFigure(n: number, room: number, px: number, cell = room) {
  const forms = [signed(n), signed(n, 0), signedCompact(n), signedCompact(n, 0)];
  const fits = (t: string, w: number) => figureEms(t) * px <= w;
  return forms.slice(0, 3).find(t => fits(t, room)) ?? (fits(forms[2], cell) ? forms[2] : null) ?? (fits(forms[3], room) ? forms[3] : null)
    ?? forms.reduce((a, b) => (figureEms(b) < figureEms(a) ? b : a));
}

export function unitValue(chips: number, bigBlind: number | null) {
  const value = bigBlind ? chips / bigBlind : chips;
  return { value, digits: bigBlind && Math.abs(value) < 100 ? 1 : 0 };
}

export function unitText(chips: number, bigBlind: number | null, unit = true) {
  const { value, digits } = unitValue(chips, bigBlind);
  return format(`u${digits}`, { maximumFractionDigits: digits }).format(value) + (unit && bigBlind ? ' BB' : '');
}

export const unitTexts = (chips: number, bigBlind: number, unit = true) => [unitText(chips, null, unit), unitText(chips, bigBlind, unit)] as const;

export const stakesText = (smallBlind: number, bigBlind: number) => `${smallBlind}/${bigBlind}`;
