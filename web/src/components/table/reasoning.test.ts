import { describe, expect, it } from 'vitest';
import type { DisplayState } from '@/lib/stream';
import { type ViewReason, reasonWholeOf, spokenMove, viewReasonOf } from './reasoning';

const said = (more: Partial<DisplayState>): DisplayState => ({ phase: 'reasoning', turn: 3, playerIdx: 1, playerName: 'Kimi', reason: 'Good odds.', action: 'RAISE', amount: 1200, ...more });

describe('the sentence of the reasoning', () => {
  it('names the player, the move with its amount in chips or big blinds, and the reason', () => {
    expect(spokenMove(said({}), null)).toEqual({ label: 'RAISE', amount: 1200, reason: 'Good odds.', sentence: 'Kimi: raise 1,200. Good odds.' });
    expect(spokenMove(said({ action: 'ALL_IN', phase: 'revealed' }), 10)).toMatchObject({ label: 'ALL-IN', sentence: 'Kimi: all-in 120 BB. Good odds.' });
  });

  it('has no amount for a fold, a check or an all-in without one, and no reason when there is none', () => {
    expect(spokenMove(said({ action: 'FOLD', amount: 0, reason: null }), null)).toEqual({ label: 'FOLD', amount: null, reason: '', sentence: 'Kimi: fold.' });
    expect(spokenMove(said({ action: 'CHECK', amount: 0, reason: ' ' }), null)?.sentence).toBe('Kimi: check.');
    expect(spokenMove(said({ action: 'ALL_IN', amount: 0 }), null)?.amount).toBeNull();
  });

  it('is not there while the player thinks or nobody is on', () => {
    expect(spokenMove(null, null)).toBeNull();
    expect(spokenMove(said({ phase: 'thinking', action: null, reason: null }), null)).toBeNull();
  });
});

describe("the reason a view change lands on", () => {
  it('draws the reason already on screen whole after a view change, types one that arrives later or after a load of ?t, and keeps the note while the stage stays', () => {
    let seen: ViewReason = { key: 'a', reason: null };
    seen = viewReasonOf(seen, true, 'b', true, '4:2|fold');
    expect(seen).toEqual({ key: 'b', reason: '4:2|fold' });
    expect(reasonWholeOf(seen, true, 'b', '4:2|fold')).toBe(true);
    expect(reasonWholeOf(seen, true, 'b', '4:3|call')).toBe(false);
    expect(viewReasonOf(seen, true, 'b', true, '4:3|call')).toBe(seen);
    expect(viewReasonOf(seen, false, 'c', true, '4:3|call')).toBe(seen);
    expect(reasonWholeOf(seen, false, 'b', '4:2|fold')).toBe(false);
    expect(reasonWholeOf({ key: 'b', reason: '' }, true, 'b', '')).toBe(false);
    expect(reasonWholeOf(seen, true, 'c', '4:2|fold')).toBe(false);
    const loaded = viewReasonOf({ key: null, reason: null }, true, 'b', false, '4:2|fold');
    expect(loaded).toEqual({ key: 'b', reason: null });
    expect(reasonWholeOf(loaded, true, 'b', '4:2|fold')).toBe(false);
  });
});
