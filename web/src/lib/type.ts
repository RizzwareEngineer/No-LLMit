// The site's type scale (owner round 11: one family, one treatment for numbers, a small fixed scale), for sizes set from
// code (a chart's text, a size fitted to a cell). The same steps as globals.css's @theme --text-* tokens, which the
// classes use (text-fine, text-small, ...): type.test.mjs keeps the two equal.
export const TYPE = { fine: 11, small: 12, body: 14, lead: 16, title: 20, display: 28 } as const;
export const STEPS: readonly number[] = Object.values(TYPE);
// The largest step no bigger than `px` (a size fitted to a box), never under the smallest (the owner's 11px floor).
export const stepAtMost = (px: number) => STEPS.reduce((a, s) => (s <= px + 1e-9 ? s : a), STEPS[0]);
