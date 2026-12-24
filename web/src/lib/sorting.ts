import type { PlayerStatePayload } from './contract';

export const rankByWinnings = <P extends Pick<PlayerStatePayload, 'winnings'>>(players: readonly P[]) => [...players].sort((a, b) => (b.winnings || 0) - (a.winnings || 0));
