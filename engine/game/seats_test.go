package game

import "testing"

func TestNextSeat(t *testing.T) {
	const (
		in     = PlayerActive
		folded = PlayerFolded
		allIn  = PlayerAllIn
	)
	cases := []struct {
		name     string
		statuses []PlayerStatus
		from     int
		holds    func(Player) bool
		want     int
	}{
		{"the seat after it", []PlayerStatus{in, in, in}, 0, Player.canAct, 1},
		{"from the last seat round to the first", []PlayerStatus{in, in, in}, 2, Player.canAct, 0},
		{"past folded seats", []PlayerStatus{in, folded, folded, in}, 0, Player.canAct, 3},
		{"past folded seats and round the end", []PlayerStatus{folded, in, in, folded}, 2, Player.canAct, 1},
		{"past an all-in seat when it has to act", []PlayerStatus{in, allIn, in}, 0, Player.canAct, 2},
		{"an all-in seat is still in the hand", []PlayerStatus{in, allIn, in}, 0, Player.InHand, 1},
		{"back to the same seat when no other is left", []PlayerStatus{folded, in, allIn}, 1, Player.canAct, 1},
		{"nobody left", []PlayerStatus{folded, allIn, folded}, 1, Player.canAct, -1},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			gs := newTable(make([]int, len(c.statuses))...)
			for i, s := range c.statuses {
				gs.Players[i].Status = s
			}
			if got := gs.nextSeat(c.from, c.holds); got != c.want {
				t.Errorf("after seat %d comes %d, want %d", c.from, got, c.want)
			}
		})
	}
	t.Run("a seat without chips is passed by the button, the blinds and the first move", func(t *testing.T) {
		gs := dealtTable(t, 1000, 0, 1000, 0, 1000)
		if small, big := gs.blindSeats(); small != 2 || big != 4 || gs.CurrentPlayerIdx != 0 {
			t.Errorf("blinds at %d and %d, seat %d acts first, want 2, 4 and 0", small, big, gs.CurrentPlayerIdx)
		}
		play(t, gs, foldMove, foldMove, streetMove)
		gs.ButtonIdx = 4
		gs.Players[0].Stack = 0
		if err := gs.StartHand(); err != nil {
			t.Fatal(err)
		}
		if gs.ButtonIdx != 2 {
			t.Errorf("button at %d, want 2", gs.ButtonIdx)
		}
	})
}
