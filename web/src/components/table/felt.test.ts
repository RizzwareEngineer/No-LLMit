import { describe, expect, it } from 'vitest';
import { BETS_AT } from './deskPlaces';
import { collectedOf, noticeWords, winnersOf } from './felt';

describe('the felt', () => {
  it('names the winner of the most chips first', () => {
    const players = [{ name: 'Kimi' }, { name: 'Grok' }];
    expect(winnersOf(players, { 0: { amount: 50, handDesc: 'Flush' }, 1: { amount: 200, handDesc: 'Full house' } }).map(w => w.name)).toEqual(['Grok', 'Kimi']);
    expect(winnersOf(players, { 5: { amount: 1, handDesc: '' } })[0].name).toBe('Player 5');
    expect(winnersOf(players, {})).toEqual([]);
  });

  it('has collected what is in the pot and no longer in front of a seat, never less than nothing', () => {
    expect([collectedOf(150, [20, 0, 30]), collectedOf(15, [5, 10]), collectedOf(0, [5]), collectedOf(40, [])]).toEqual([100, 0, 0, 40]);
  });

  it('keeps a place for the bet of each of the nine seats', () => {
    expect(BETS_AT.map(b => b.seat).sort()).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8]);
    expect(BETS_AT.find(b => b.seat === 6)?.style).toEqual({ bottom: 8, left: '25%', transform: 'translateX(-50%)' });
    expect(BETS_AT.find(b => b.seat === 3)?.style).toEqual({ right: 10, top: '25%', transform: 'translateY(-50%)' });
  });

  it('says when a closed table reopens, else its message, and no message twice', () => {
    const now = Date.parse('2026-01-01T00:00:00Z');
    expect(noticeWords({ kind: 'closed', message: 'Back soon.', reopensAt: '2026-01-01T02:00:00Z' }, now)).toEqual({ headline: 'Table closed.', detail: expect.stringMatching(/^Reopens at .+ your time \(in 2h.*\)\.$/) });
    expect(noticeWords({ kind: 'closed', message: 'Back soon.' }, now)).toEqual({ headline: 'Table closed.', detail: 'Back soon.' });
    expect(noticeWords({ kind: 'outage', message: 'Back soon.' }, now)).toEqual({ headline: 'Back soon.', detail: '' });
  });
});
