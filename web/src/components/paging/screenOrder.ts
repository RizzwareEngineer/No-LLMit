export const SCREENS = ['stats', 'about'] as const;
export const END_SCREEN = 'about';
export const WINDOW = 'relative h-[max(100svh,var(--win-min,0px))] snap-start snap-always flex flex-col px-0 pt-[calc(var(--top-h)+var(--spacing-s2))] pb-[calc(var(--bar-h,0px)+var(--spacing-s2))]';
const ABOUT_BASE = 'relative snap-start snap-always -mx-s3 bg-page';
export const ABOUT_WINDOW = `${ABOUT_BASE} h-svh`;
export const TILES = { race: 'Trends', 'stats-table': 'Profiles', pairwise: 'Matchups' } as const;
export type Tile = keyof typeof TILES;
export const isTile = (id: string): id is Tile => Object.hasOwn(TILES, id);
