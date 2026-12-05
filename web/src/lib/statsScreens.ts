export const SCREENS = ['stats', 'about', 'race', 'stats-table', 'pairwise'] as const;
export const END_SCREEN = 'about';
export const CARD_SCREENS: readonly string[] = ['race', 'stats-table', 'pairwise'];
export const backOf = (id: string) => (CARD_SCREENS.includes(id) ? 'overview' : undefined);
export const fromCard = (back: string | undefined, dir: 1 | -1): { overview: boolean; then: 1 | -1 | null } =>
  back === 'overview' ? { overview: true, then: dir > 0 ? dir : null } : { overview: false, then: null };
