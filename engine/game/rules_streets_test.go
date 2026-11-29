package game

import (
	"reflect"
	"slices"
	"strings"
	"testing"
)

var checkedToTheRiver = []move{callMove, callMove, checkMove, streetMove, checkMove, checkMove, checkMove, streetMove, checkMove, checkMove, checkMove, streetMove, checkMove, checkMove, checkMove}

func TestStreets(t *testing.T) {
	t.Run("a hand starts preflop with two cards to each seat and no board", func(t *testing.T) {
		gs := dealtTable(t, 1000, 1000, 1000)
		if gs.Street != StreetPreflop || len(gs.CommunityCards) != 0 {
			t.Errorf("street %s, board %v", gs.Street, gs.CommunityCards)
		}
		for i, p := range gs.Players {
			if len(p.HoleCards) != 2 {
				t.Errorf("seat %d holds %v", i, p.HoleCards)
			}
		}
	})
	t.Run("hole cards are dealt one at a time starting left of the button", func(t *testing.T) {
		gs := dealtTable(t, 1000, 1000, 1000)
		deck := gs.DeckOrder()
		for k, seat := range []int{1, 2, 0} {
			got := CardStrings(gs.Players[seat].HoleCards)
			if want := []string{deck[k], deck[k+3]}; !reflect.DeepEqual(got, want) {
				t.Errorf("seat %d holds %v, want %v", seat, got, want)
			}
		}
	})
	t.Run("the flop is three cards dealt after burning one", func(t *testing.T) {
		gs := dealtAndPlayed(t, []int{1000, 1000, 1000}, callMove, callMove, checkMove, streetMove)
		if got, want := CardStrings(gs.CommunityCards), gs.DeckOrder()[7:10]; gs.Street != StreetFlop || !reflect.DeepEqual(got, want) {
			t.Errorf("%s board %v, want the flop %v", gs.Street, got, want)
		}
	})
	t.Run("the turn is one card dealt after burning one", func(t *testing.T) {
		gs := dealtAndPlayed(t, []int{1000, 1000, 1000}, checkedToTheRiver[:8]...)
		if got, want := CardStrings(gs.CommunityCards), gs.DeckOrder()[7:12]; gs.Street != StreetTurn || !reflect.DeepEqual(got, slices.Delete(slices.Clone(want), 3, 4)) {
			t.Errorf("%s board %v, want %v without the burn", gs.Street, got, want)
		}
	})
	t.Run("the river is one card dealt after burning one", func(t *testing.T) {
		gs := dealtAndPlayed(t, []int{1000, 1000, 1000}, checkedToTheRiver[:12]...)
		deck := gs.DeckOrder()
		want := []string{deck[7], deck[8], deck[9], deck[11], deck[13]}
		if got := CardStrings(gs.CommunityCards); gs.Street != StreetRiver || !reflect.DeepEqual(got, want) {
			t.Errorf("%s board %v, want %v", gs.Street, got, want)
		}
	})
	t.Run("the streets run preflop, flop, turn, river, then the showdown completes the hand", func(t *testing.T) {
		gs := dealtAndPlayed(t, []int{1000, 1000, 1000}, callMove, callMove, checkMove)
		got := []Street{gs.Street}
		for !gs.IsHandComplete() {
			for gs.IsWaitingForAction() {
				act(t, gs, ActionCheck, 0)
			}
			play(t, gs, streetMove)
			got = append(got, gs.Street)
		}
		if want := []Street{StreetPreflop, StreetFlop, StreetTurn, StreetRiver, StreetComplete}; !reflect.DeepEqual(got, want) {
			t.Errorf("streets %v, want %v", got, want)
		}
	})
	t.Run("a hand at the showdown step completes at the next advance", func(t *testing.T) {
		gs := dealtAndPlayed(t, []int{1000, 1000, 1000}, checkedToTheRiver...)
		gs.Street = StreetShowdown
		play(t, gs, streetMove)
		if !gs.IsHandComplete() || gs.NeedToAdvanceStreet() || gs.IsWaitingForAction() {
			t.Errorf("street %s, needs advance %v, player %d to act", gs.Street, gs.NeedToAdvanceStreet(), gs.CurrentPlayerIdx)
		}
	})
	t.Run("after the flop the first seat still in left of the button acts first", func(t *testing.T) {
		gs := dealtAndPlayed(t, []int{1000, 1000, 1000, 1000}, callMove, callMove, foldMove, checkMove, streetMove)
		if gs.CurrentPlayerIdx != 2 {
			t.Errorf("player %d acts first on the flop, want the big blind (2) with the small blind folded", gs.CurrentPlayerIdx)
		}
	})
	t.Run("after the flop the button acts last", func(t *testing.T) {
		gs := dealtAndPlayed(t, []int{1000, 1000, 1000}, callMove, callMove, checkMove, streetMove)
		var order []int
		for gs.IsWaitingForAction() {
			order = append(order, gs.CurrentPlayerIdx)
			act(t, gs, ActionCheck, 0)
		}
		if want := []int{1, 2, 0}; !reflect.DeepEqual(order, want) {
			t.Errorf("flop order %v, want %v", order, want)
		}
	})
	t.Run("a new street clears every bet and the bet to call", func(t *testing.T) {
		gs := dealtAndPlayed(t, []int{1000, 1000, 1000}, raiseTo(60), callMove, raiseTo(200), callMove, callMove, streetMove)
		for i, p := range gs.Players {
			if p.CurrentBet != 0 || p.HasActedThisRound || p.RaiseClosed || p.TotalBetThisHand != 200 {
				t.Errorf("seat %d: bet %d, acted %v, closed %v, put in %d", i, p.CurrentBet, p.HasActedThisRound, p.RaiseClosed, p.TotalBetThisHand)
			}
		}
		if gs.CurrentBet != 0 || gs.MinRaise != 10 || gs.SimplifiedPotCalculation() != 600 {
			t.Errorf("bet to call %d, raise size %d, pot %d", gs.CurrentBet, gs.MinRaise, gs.SimplifiedPotCalculation())
		}
	})
	t.Run("the betting round ends only when everyone has acted and the bets are equal", func(t *testing.T) {
		gs := dealtAndPlayed(t, []int{1000, 1000, 1000}, callMove, callMove)
		if gs.NeedToAdvanceStreet() || gs.CurrentPlayerIdx != 2 {
			t.Fatalf("the round ended before the big blind acted (player %d to act)", gs.CurrentPlayerIdx)
		}
		play(t, gs, checkMove)
		if !gs.NeedToAdvanceStreet() || gs.IsWaitingForAction() {
			t.Errorf("the round did not end after everyone matched the big blind")
		}
	})
	t.Run("an all-in call for exactly the bet ends the round when everyone else has acted", func(t *testing.T) {
		gs := dealtAndPlayed(t, []int{1000, 1000, 100}, raiseTo(100), callMove, allInMove)
		if gs.IsWaitingForAction() || !gs.NeedToAdvanceStreet() || gs.CurrentBet != 100 || gs.MinRaise != 90 {
			t.Errorf("player %d asked again; bet %d, raise size %d", gs.CurrentPlayerIdx, gs.CurrentBet, gs.MinRaise)
		}
	})
	t.Run("a bet gives every player who already acted another turn", func(t *testing.T) {
		gs := dealtAndPlayed(t, []int{1000, 1000, 1000}, callMove, callMove, checkMove, streetMove, checkMove, raiseTo(30), callMove)
		if gs.CurrentPlayerIdx != 1 || gs.NeedToAdvanceStreet() {
			t.Errorf("player %d to act, want the small blind who checked before the bet", gs.CurrentPlayerIdx)
		}
	})
	t.Run("a folded seat is skipped when the turn passes", func(t *testing.T) {
		gs := dealtAndPlayed(t, []int{1000, 1000, 1000, 1000}, raiseTo(30), foldMove, callMove, callMove, streetMove)
		var order []int
		for gs.IsWaitingForAction() {
			order = append(order, gs.CurrentPlayerIdx)
			act(t, gs, ActionCheck, 0)
		}
		if want := []int{1, 2, 3}; !reflect.DeepEqual(order, want) {
			t.Errorf("flop order %v, want %v without the folded button", order, want)
		}
	})
	t.Run("a hand folded to one player ends at the next advance without dealing the rest of the board", func(t *testing.T) {
		gs := dealtAndPlayed(t, []int{1000, 1000, 1000}, foldMove, foldMove)
		if gs.IsWaitingForAction() || !gs.NeedToAdvanceStreet() {
			t.Fatalf("player %d asked to act alone in the hand", gs.CurrentPlayerIdx)
		}
		play(t, gs, streetMove)
		if !gs.IsHandComplete() || len(gs.CommunityCards) != 0 || gs.Players[2].Stack != 1005 {
			t.Errorf("complete %v, board %v, big blind has %d (want 1005)", gs.IsHandComplete(), gs.CommunityCards, gs.Players[2].Stack)
		}
	})
	t.Run("with every player all-in the rest of the board is dealt a street per advance without asking anyone", func(t *testing.T) {
		gs := dealtAndPlayed(t, []int{100, 100, 100}, allInMove, callMove, callMove)
		var boards []int
		for !gs.IsHandComplete() {
			if gs.IsWaitingForAction() {
				t.Fatalf("player %d asked to act in a run-out", gs.CurrentPlayerIdx)
			}
			play(t, gs, streetMove)
			boards = append(boards, len(gs.CommunityCards))
		}
		if want := []int{3, 4, 5, 5}; !reflect.DeepEqual(boards, want) || stacksTotal(gs) != 300 {
			t.Errorf("boards %v, want %v; %d chips on the table", boards, want, stacksTotal(gs))
		}
	})
	t.Run("with one player left holding chips the board runs out without asking it", func(t *testing.T) {
		gs := dealtAndPlayed(t, []int{1000, 50, 30}, raiseTo(100), callMove, callMove)
		playOut(t, gs)
		if len(gs.CommunityCards) != 5 || stacksTotal(gs) != 1080 || gs.Players[0].Stack < 950 {
			t.Errorf("board %v, %d chips in all (1080), the covering stack has %d (at least its uncalled 50 back)", gs.CommunityCards, stacksTotal(gs), gs.Players[0].Stack)
		}
	})
	t.Run("the hand's action history is cleared once the hand ends", func(t *testing.T) {
		gs := dealtAndPlayed(t, []int{1000, 1000, 1000}, checkedToTheRiver...)
		play(t, gs, streetMove)
		if len(gs.LLMActionsThisHand) != 0 {
			t.Errorf("history kept %d actions", len(gs.LLMActionsThisHand))
		}
	})
}

func toShowdown(t *testing.T, gs *GameState, board string, holes ...string) {
	t.Helper()
	gs.CommunityCards = hand(strings.Fields(board)...)
	for i, h := range holes {
		gs.Players[i].HoleCards = hand(strings.Fields(h)...)
	}
	play(t, gs, streetMove)
}

func TestShowdown(t *testing.T) {
	t.Run("the best hand wins the pot and its hand is described", func(t *testing.T) {
		gs := dealtAndPlayed(t, []int{1000, 1000, 1000}, checkedToTheRiver...)
		toShowdown(t, gs, "2c 7d 9h Js Kd", "Ah Ad", "3s 4s", "Kh Qc")
		want := []Winner{{PlayerIdx: 0, Amount: 30, HandType: OnePair, HandDesc: "Pair of Aces", EligiblePlayers: []int{0, 1, 2}, PotNumber: 1}}
		if !reflect.DeepEqual(gs.Winners, want) || !gs.IsHandComplete() || gs.Players[0].Stack != 1020 {
			t.Errorf("winners %+v, want %+v; winner has %d (1020)", gs.Winners, want, gs.Players[0].Stack)
		}
	})
	t.Run("winners are listed pot by pot, main pot first, each with its own hand", func(t *testing.T) {
		gs := dealtAndPlayed(t, []int{100, 1000, 1000}, allInMove, raiseTo(300), callMove, streetMove,
			checkMove, checkMove, streetMove, checkMove, checkMove, streetMove, checkMove, checkMove)
		toShowdown(t, gs, "2c 7d 9h Js Kd", "Ah Ad", "3s 4s", "Kh Qc")
		want := []Winner{
			{PlayerIdx: 0, Amount: 300, HandType: OnePair, HandDesc: "Pair of Aces", EligiblePlayers: []int{0, 1, 2}, PotNumber: 1},
			{PlayerIdx: 2, Amount: 400, HandType: OnePair, HandDesc: "Pair of Kings", EligiblePlayers: []int{1, 2}, PotNumber: 2},
		}
		if !reflect.DeepEqual(gs.Winners, want) {
			t.Errorf("winners\n %+v\nwant\n %+v", gs.Winners, want)
		}
		if got := []int{gs.Players[0].Stack, gs.Players[1].Stack, gs.Players[2].Stack}; !reflect.DeepEqual(got, []int{300, 700, 1100}) {
			t.Errorf("stacks %v, want [300 700 1100]", got)
		}
	})
	t.Run("when the board plays the pot is split and the odd chip goes to the first winner left of the button", func(t *testing.T) {
		gs := dealtAndPlayed(t, []int{1000, 1000, 1000}, raiseTo(25), foldMove, callMove, streetMove,
			checkMove, checkMove, streetMove, checkMove, checkMove, streetMove, checkMove, checkMove)
		toShowdown(t, gs, "Ah Kh Qh Jh Th", "2c 3d", "4c 5d", "6c 7d")
		want := []Winner{
			{PlayerIdx: 2, Amount: 28, HandType: RoyalFlush, HandDesc: "Royal Flush", EligiblePlayers: []int{0, 2}, PotNumber: 1},
			{PlayerIdx: 0, Amount: 27, HandType: RoyalFlush, HandDesc: "Royal Flush", EligiblePlayers: []int{0, 2}, PotNumber: 1},
		}
		if !reflect.DeepEqual(gs.Winners, want) {
			t.Errorf("winners\n %+v\nwant\n %+v", gs.Winners, want)
		}
	})
	t.Run("a folded hand never wins at the showdown even when it is best", func(t *testing.T) {
		gs := dealtAndPlayed(t, []int{1000, 1000, 1000}, raiseTo(25), foldMove, callMove, streetMove,
			checkMove, checkMove, streetMove, checkMove, checkMove, streetMove, checkMove, checkMove)
		toShowdown(t, gs, "2c 7d 9h Js Kd", "3s 4s", "Ah Ad", "Kh Qc")
		if len(gs.Winners) != 1 || gs.Winners[0].PlayerIdx != 2 || gs.Winners[0].Amount != 55 {
			t.Errorf("winners %+v, want seat 2 paid 55", gs.Winners)
		}
	})
	t.Run("the winning hand is described from the best five of its seven cards", func(t *testing.T) {
		gs := dealtAndPlayed(t, []int{1000, 1000, 1000}, checkedToTheRiver...)
		toShowdown(t, gs, "Td Tc 5s 9h 2c", "Th 5h", "3s 4s", "Kh Qc")
		if w := gs.Winners; len(w) != 1 || w[0].HandType != FullHouse || w[0].HandDesc != "Full House, Tens full of 5s" {
			t.Errorf("winners %+v", w)
		}
	})
}
