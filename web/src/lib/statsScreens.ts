export const ABOUT_SCREENS = ['about', 'about-good-to-know'] as const;
export type AboutScreen = (typeof ABOUT_SCREENS)[number];
export const SCREENS = ['stats', ...ABOUT_SCREENS, 'race', 'stats-table', 'pairwise'] as const;
export const END_SCREEN: AboutScreen = ABOUT_SCREENS[ABOUT_SCREENS.length - 1];
export const isAboutScreen = (id: string): id is AboutScreen => (ABOUT_SCREENS as readonly string[]).includes(id);
export const WINDOW = `relative h-[max(100svh,var(--win-min,0px))] snap-start snap-always flex flex-col px-0 pt-[calc(var(--top-h)+8px)] pb-[calc(var(--bar-h,0px)+8px)]`;
const ABOUT_BASE = 'relative snap-start snap-always -mx-3 bg-(--page)';
export const ABOUT_WINDOW = `${ABOUT_BASE} h-svh`;
export const CARD_SCREENS: readonly string[] = ['race', 'stats-table', 'pairwise'];
export const backOf = (id: string) => (CARD_SCREENS.includes(id) ? 'overview' : undefined);
export const fromCard = (back: string | undefined, dir: 1 | -1): { overview: boolean; then: 1 | -1 | null } =>
  back === 'overview' ? { overview: true, then: dir > 0 ? dir : null } : { overview: false, then: null };
