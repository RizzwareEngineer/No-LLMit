package game

import "testing"

func netOf(gs *GameState, start []int) []int {
	var out []int
	for i, p := range gs.Players {
		out = append(out, p.Stack-start[i])
	}
	return out
}

func sum(xs []int) int {
	total := 0
	for _, x := range xs {
		total += x
	}
	return total
}

func TestAShortAllInAgainstTheBigBlindAloneReturnsTheBigBlindsUncalledChips(t *testing.T) {
	start := []int{8, 108, 233}
	gs := dealtAndPlayed(t, start, allInMove, foldMove)
	if gs.IsWaitingForAction() {
		t.Fatalf("seat %d is asked to act; the big blind has no option against a short all-in with nobody else left", gs.CurrentPlayerIdx)
	}
	playOut(t, gs)
	got := netOf(gs, start)
	shove, bb := got[0], got[2]
	if got[1] != -5 || sum(got) != 0 || min(shove, bb) != -8 || max(shove, bb) != 13 {
		t.Errorf("nets %v: the small blind loses its 5 and the big blind risks only the 8 the all-in covers", got)
	}
	if amount := gs.Winners[0].Amount; len(gs.Winners) != 1 || amount != 21 {
		t.Errorf("winners %+v, want one winner of the 21 chips contested", gs.Winners)
	}
	for i, p := range gs.Players {
		if p.Winnings != got[i] {
			t.Errorf("seat %d winnings %d, net %d", i, p.Winnings, got[i])
		}
	}
}

func TestEveryFoldedSeatGetsBackWhatTheLastPlayerDidNotCover(t *testing.T) {
	gs := newTable(0, 500, 500, 500)
	put := []int{40, 100, 60, 25}
	status := []PlayerStatus{PlayerAllIn, PlayerFolded, PlayerFolded, PlayerFolded}
	for i := range gs.Players {
		gs.Players[i].TotalBetThisHand = put[i]
		gs.Players[i].Status = status[i]
	}
	w := gs.awardPotToLastPlayer()
	if w == nil || w.PlayerIdx != 0 || w.Amount != 145 {
		t.Fatalf("winner %+v, want seat 0 winning 40+40+40+25", w)
	}
	stacks := []int{gs.Players[0].Stack, gs.Players[1].Stack, gs.Players[2].Stack, gs.Players[3].Stack}
	if stacks[0] != 145 || stacks[1] != 560 || stacks[2] != 520 || stacks[3] != 500 {
		t.Errorf("stacks %v, want [145 560 520 500]", stacks)
	}
	win := 0
	for i, p := range gs.Players {
		win += p.Winnings
		if i > 0 && -p.Winnings != min(put[i], 40) {
			t.Errorf("seat %d lost %d, want %d", i, -p.Winnings, min(put[i], 40))
		}
	}
	if win != 0 {
		t.Errorf("winnings sum to %d", win)
	}
}
