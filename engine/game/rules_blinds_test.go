package game

import (
	"reflect"
	"testing"
)

func TestBlindsAndTheButton(t *testing.T) {
	t.Run("the first hand keeps the button where the draw put it", func(t *testing.T) {
		gs := newTable(1000, 1000, 1000, 1000)
		gs.ButtonIdx = 2
		if err := gs.StartHand(); err != nil {
			t.Fatal(err)
		}
		if gs.ButtonIdx != 2 {
			t.Errorf("button on seat %d, want 2", gs.ButtonIdx)
		}
	})
	t.Run("the small blind is left of the button and the big blind left of the small blind", func(t *testing.T) {
		gs := dealtTable(t, 1000, 1000, 1000, 1000)
		if got, want := bets(gs), []int{0, 5, 10, 0}; !reflect.DeepEqual(got, want) {
			t.Errorf("blinds posted %v, want %v", got, want)
		}
		if gs.Players[1].Stack != 995 || gs.Players[2].Stack != 990 || gs.SimplifiedPotCalculation() != 15 {
			t.Errorf("stacks %d and %d, pot %d; want 995, 990 and 15", gs.Players[1].Stack, gs.Players[2].Stack, gs.SimplifiedPotCalculation())
		}
	})
	t.Run("preflop the first player to act is left of the big blind", func(t *testing.T) {
		gs := dealtTable(t, 1000, 1000, 1000, 1000)
		if gs.CurrentPlayerIdx != 3 {
			t.Errorf("player %d acts first, want 3", gs.CurrentPlayerIdx)
		}
	})
	t.Run("the big blind acts last preflop and may check its option when everyone calls", func(t *testing.T) {
		gs := dealtAndPlayed(t, []int{1000, 1000, 1000, 1000}, callMove, callMove, callMove)
		if gs.CurrentPlayerIdx != 2 || !offers(gs, ActionCheck) || !offers(gs, ActionRaise) {
			t.Errorf("player %d to act with %+v, want the big blind with check and raise", gs.CurrentPlayerIdx, gs.GetValidActions())
		}
	})
	t.Run("heads-up the button posts the small blind, acts first preflop and acts last after the flop", func(t *testing.T) {
		gs := dealtTable(t, 1000, 1000)
		if got, want := bets(gs), []int{5, 10}; !reflect.DeepEqual(got, want) || gs.CurrentPlayerIdx != 0 {
			t.Errorf("blinds %v and player %d to act, want %v and the button", got, gs.CurrentPlayerIdx, want)
		}
		play(t, gs, callMove, checkMove, streetMove)
		first := gs.CurrentPlayerIdx
		play(t, gs, checkMove)
		if first != 1 || gs.CurrentPlayerIdx != 0 {
			t.Errorf("flop order %d then %d, want 1 then the button", first, gs.CurrentPlayerIdx)
		}
	})
	t.Run("a busted seat is dealt no cards and is out of the hand", func(t *testing.T) {
		gs := newTable(1000, 1000, 1000, 1000)
		bust(gs, 1)
		if err := gs.StartHand(); err != nil {
			t.Fatal(err)
		}
		if len(gs.Players[1].HoleCards) != 0 || gs.Players[1].Status == PlayerActive {
			t.Errorf("busted seat holds %v with status %s", gs.Players[1].HoleCards, gs.Players[1].Status)
		}
	})
	t.Run("a small blind shorter than the blind posts what it has and is all-in", func(t *testing.T) {
		gs := dealtTable(t, 1000, 3, 1000)
		sb := gs.Players[1]
		if sb.CurrentBet != 3 || sb.Stack != 0 || sb.Status != PlayerAllIn || gs.CurrentBet != 10 {
			t.Errorf("small blind posted %d, has %d, %s; bet to call %d", sb.CurrentBet, sb.Stack, sb.Status, gs.CurrentBet)
		}
	})
	t.Run("a big blind shorter than the blind posts what it has and the bet to call stays the full blind", func(t *testing.T) {
		gs := dealtTable(t, 1000, 1000, 7)
		bb := gs.Players[2]
		if bb.CurrentBet != 7 || bb.Stack != 0 || bb.Status != PlayerAllIn || gs.CurrentBet != 10 || gs.MinRaise != 10 {
			t.Errorf("big blind posted %d, has %d, %s; bet to call %d, raise size %d", bb.CurrentBet, bb.Stack, bb.Status, gs.CurrentBet, gs.MinRaise)
		}
		if want := (ValidAction{Type: ActionCall, MinAmount: 10}); !reflect.DeepEqual(gs.GetValidActions()[1], want) {
			t.Errorf("the button is offered %+v, want %+v", gs.GetValidActions()[1], want)
		}
	})
	t.Run("a hand cannot start with fewer than two seats holding chips", func(t *testing.T) {
		gs := newTable(1000, 0, 0)
		if err := gs.StartHand(); err == nil || gs.HandNumber != 0 {
			t.Errorf("a hand started with one stack: err %v, hand %d", err, gs.HandNumber)
		}
	})
}
