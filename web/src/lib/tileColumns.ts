export const TILE_CORE = ['hands', 'vpip', 'pfr', 'af'] as const;
export const TILE_MORE = ['bb100', 'three_bet', 'cbet'] as const;
export const TILE_ROOMY = '@max-[40rem]:hidden';
const shown: readonly string[] = [...TILE_CORE, ...TILE_MORE];
export const tileColumns = <T extends { key: string }>(card: readonly T[]) => card.filter(c => shown.includes(c.key));
export const roomyOnly = (key: string) => (TILE_MORE as readonly string[]).includes(key);
