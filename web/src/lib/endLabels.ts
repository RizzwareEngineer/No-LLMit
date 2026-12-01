export const digitsAs = (t: string, d = '8') => t.replace(/\d/g, d);
export const widestValue = (values: string[], least = '') =>
  digitsAs([least, ...values].reduce((a, b) => (b.length > a.length ? b : a), ''));
export const labelWidth = ({ rank, logo, name, value, gaps }: { rank: number; logo: number; name: number; value: number; gaps: number }) =>
  rank + logo + name + value + gaps;
export const labelRoom = (widths: number[], gap: number, most: number) => Math.min(most, Math.max(0, ...widths) + gap);
