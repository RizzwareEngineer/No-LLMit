export const TILE_CORE = ['hands', 'vpip', 'pfr', 'af'] as const;
const shown: readonly string[] = TILE_CORE;
export const tileColumns = <T extends { key: string }>(card: readonly T[]) => card.filter(c => shown.includes(c.key));
