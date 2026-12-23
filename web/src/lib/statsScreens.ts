export const SCREENS = ['stats', 'about'] as const;
export const END_SCREEN = 'about';
export const WINDOW = `relative h-[max(100svh,var(--win-min,0px))] snap-start snap-always flex flex-col px-0 pt-[calc(var(--top-h)+var(--spacing-s2))] pb-[calc(var(--bar-h,0px)+var(--spacing-s2))]`;
const ABOUT_BASE = 'relative snap-start snap-always -mx-s3 bg-(--page)';
export const ABOUT_WINDOW = `${ABOUT_BASE} h-svh`;
export const TILES = ['race', 'stats-table', 'pairwise'] as const;
export type Tile = (typeof TILES)[number];
export const isTile = (id: string): id is Tile => (TILES as readonly string[]).includes(id);
export const backOf = (id: string) => (isTile(id) ? 'overview' : undefined);
export const fromCard = (back: string | undefined, dir: 1 | -1): { overview: boolean; then: 1 | -1 | null } =>
  back === 'overview' ? { overview: true, then: dir > 0 ? dir : null } : { overview: false, then: null };
