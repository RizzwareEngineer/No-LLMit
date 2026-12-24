import { describe, expect, it } from 'vitest';
import { rankByWinnings } from './sorting';

describe("this session's Profits & Losses", () => {
  it('ranks the seats by winnings, most first, a seat with none as zero', () => {
    const seats = [{ id: 'a', winnings: -20 }, { id: 'b', winnings: 50 }, { id: 'c', winnings: 0 }, { id: 'd', winnings: undefined as unknown as number }, { id: 'e', winnings: 5 }];
    expect(rankByWinnings(seats).map(s => s.id)).toEqual(['b', 'e', 'c', 'd', 'a']);
    expect(seats.map(s => s.id)).toEqual(['a', 'b', 'c', 'd', 'e']);
  });
});
