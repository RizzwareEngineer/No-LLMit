export const PILE = [5, 4, 5, 3, 4] as const;

export function chipStacks(amount: number): number[] {
  if (amount <= 0) return [];
  const cols = amount < 100 ? 1 : amount < 300 ? 2 : amount < 1000 ? 3 : amount < 3000 ? 4 : 5;
  const height = (i: number) => (amount < 10 ? 1 : amount < 100 ? Math.min(4, 2 + Math.floor(amount / 35)) : PILE[i]);
  return Array.from({ length: cols }, (_, i) => height(i));
}

export const PER_COL = 7, MAX_COLS = 3, CAP_BB = 1000;
export const chipsFor = (bbs: number) => (bbs <= 0 ? 0 : Math.min(20, Math.max(1, Math.round(0.632 * Math.sqrt(bbs)))));
export const meterFor = (bbs: number) => (bbs <= 0 ? 0 : Math.min(1, Math.sqrt(bbs / CAP_BB)));
