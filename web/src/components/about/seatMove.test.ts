import { describe, expect, it } from 'vitest';
import { PILL_H, SEAT_BADGE, badgeSpot, deskMoveSpot, edgesOf, phoneMoveSpot, type SeatLook } from './seatMove';

describe('the move beside the seat', () => {
  const table = edgesOf({ x: 0, y: 0, w: 1000, h: 600 }), seat = edgesOf({ x: 400, y: 100, w: 200, h: 60 });
  const look: SeatLook = { seat, action: { x: 420, y: 120, w: 60, h: 20 }, hole: { x: 540, y: 105, w: 50, h: 50 }, table, others: [], cards: [], soft: [] };

  it('covers the action on the seat, up to the cards', () => {
    expect(deskMoveSpot(look, 80, 600)).toMatchObject({ x: 540 - PILL_H / 2 - 2, y: 130, w: 540 - 420 - PILL_H / 2 + 2, phone: false });
  });

  it('goes under the seat when something is in its way, and back beside it when no place is free', () => {
    const inTheWay = edgesOf({ x: 380, y: 115, w: 100, h: 30 });
    expect(deskMoveSpot({ ...look, others: [inTheWay] }, 80, 600).y).toBe(Math.round(160 + 4 + PILL_H / 2));
    expect(deskMoveSpot({ ...look, others: [table] }, 80, 600).y).toBe(130);
  });

  it('puts the badge towards the middle of the table, clear of what may not be covered, or leaves it out', () => {
    const at = badgeSpot(seat, table, SEAT_BADGE, [])!;
    expect(at).toEqual({ x: 500 - SEAT_BADGE / 2, y: 164 });
    const under = edgesOf({ x: 300, y: 161, w: 400, h: 100 });
    expect(badgeSpot(seat, table, SEAT_BADGE, [under])!.y).toBeLessThan(160);
    expect(badgeSpot(seat, table, SEAT_BADGE, [], [under])!.y, 'a soft place is kept clear while another is free').toBeLessThan(160);
    expect(badgeSpot(seat, table, SEAT_BADGE, [table])).toBeNull();
    expect(deskMoveSpot({ ...look, table: null }, 80, 600).badge).toBeNull();
  });

  it('stands on the label of the seat on a phone, without a badge', () => {
    expect(phoneMoveSpot({ x: 10, y: 20, w: 40, h: 10 })).toEqual({ x: 30, y: 25, w: 0, phone: true, badge: null });
  });
});
