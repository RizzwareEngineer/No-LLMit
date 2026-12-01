export const TYPE = { fine: 11, small: 12, body: 14, lead: 16, title: 20, display: 28 } as const;
export const STEPS: readonly number[] = Object.values(TYPE);
export const stepAtMost = (px: number) => STEPS.reduce((a, s) => (s <= px + 1e-9 ? s : a), STEPS[0]);
