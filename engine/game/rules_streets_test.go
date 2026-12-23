package game

import (
	"reflect"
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
	t.Run("after the flop the first seat still in left of the button acts first", func(t *testing.T) {
		gs := dealtAndPlayed(t, []int{1000, 1000, 1000, 1000}, callMove, callMove, foldMove, checkMove, streetMove)
		if gs.CurrentPlayerIdx != 2 {
			t.Errorf("player %d acts first on the flop, want the big blind (2) with the small blind folded", gs.CurrentPlayerIdx)
		}
	})
	t.Run("a new street clears every bet and the bet to call", func(t *testing.T) {
		gs := dealtAndPlayed(t, []int{1000, 1000, 1000}, raiseTo(60), callMove, raiseTo(200), callMove, callMove, streetMove)
		for i, p := range gs.Players {
			if p.CurrentBet != 0 || p.HasActedThisRound || p.RaiseClosed || p.TotalBetThisHand != 200 {
				t.Errorf("seat %d: bet %d, acted %v, closed %v, put in %d", i, p.CurrentBet, p.HasActedThisRound, p.RaiseClosed, p.TotalBetThisHand)
			}
		}
		if gs.CurrentBet != 0 || gs.MinRaise != 10 || gs.PotTotal() != 600 {
			t.Errorf("bet to call %d, raise size %d, pot %d", gs.CurrentBet, gs.MinRaise, gs.PotTotal())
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
	t.Run("with one player left holding chips the board runs out without asking it", func(t *testing.T) {
		gs := dealtAndPlayed(t, []int{1000, 50, 30}, raiseTo(100), callMove, callMove)
		playOut(t, gs)
		if len(gs.CommunityCards) != 5 || stacksTotal(gs) != 1080 || gs.Players[0].Stack < 950 {
			t.Errorf("board %v, %d chips in all (1080), the covering stack has %d (at least its uncalled 50 back)", gs.CommunityCards, stacksTotal(gs), gs.Players[0].Stack)
		}
	})
	t.Run("a raise closed by a short all-in is open again on the next street", func(t *testing.T) {
		gs := dealtAndPlayed(t, []int{1000, 30, 1000}, raiseTo(25), allInMove, callMove)
		closed := !offers(gs, ActionRaise)
		play(t, gs, callMove, streetMove, checkMove)
		if !closed || gs.CurrentPlayerIdx != 0 || !offers(gs, ActionRaise) {
			t.Errorf("closed before the flop: %v; on the flop player %d is offered %+v", closed, gs.CurrentPlayerIdx, gs.LegalActions())
		}
	})
	t.Run("clearing a hand keeps who the players are, their chips and their winnings", func(t *testing.T) {
		gs := dealtAndPlayed(t, []int{1000, 1000, 1000}, raiseTo(60), foldMove, foldMove, streetMove)
		gs.ClearHand()
		want := []Player{
			{ID: "1", Name: "A", Stack: 1015, HandStartStack: 1015, Winnings: 15, HoleCards: []Card{}},
			{ID: "2", Name: "B", Stack: 995, HandStartStack: 995, Winnings: -5, HoleCards: []Card{}},
			{ID: "3", Name: "C", Stack: 990, HandStartStack: 990, Winnings: -10, HoleCards: []Card{}},
		}
		if !reflect.DeepEqual(gs.Players, want) {
			t.Errorf("players\n %+v\nwant\n %+v", gs.Players, want)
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
		want := []Pot{{Amount: 30, EligiblePlayers: []int{0, 1, 2}, Winners: []Winner{{PlayerIdx: 0, Amount: 30, HandDesc: "Pair of Aces"}}}}
		if !reflect.DeepEqual(gs.Pots, want) || !gs.IsHandComplete() || gs.Players[0].Stack != 1020 {
			t.Errorf("pots %+v, want %+v; winner has %d (1020)", gs.Pots, want, gs.Players[0].Stack)
		}
	})
	t.Run("winners are listed pot by pot, main pot first, each with its own hand", func(t *testing.T) {
		gs := dealtAndPlayed(t, []int{100, 1000, 1000}, allInMove, raiseTo(300), callMove, streetMove,
			checkMove, checkMove, streetMove, checkMove, checkMove, streetMove, checkMove, checkMove)
		toShowdown(t, gs, "2c 7d 9h Js Kd", "Ah Ad", "3s 4s", "Kh Qc")
		want := []Pot{
			{Amount: 300, EligiblePlayers: []int{0, 1, 2}, Winners: []Winner{{PlayerIdx: 0, Amount: 300, HandDesc: "Pair of Aces"}}},
			{Amount: 400, EligiblePlayers: []int{1, 2}, Winners: []Winner{{PlayerIdx: 2, Amount: 400, HandDesc: "Pair of Kings"}}},
		}
		if !reflect.DeepEqual(gs.Pots, want) {
			t.Errorf("pots\n %+v\nwant\n %+v", gs.Pots, want)
		}
		if got := []int{gs.Players[0].Stack, gs.Players[1].Stack, gs.Players[2].Stack}; !reflect.DeepEqual(got, []int{300, 700, 1100}) {
			t.Errorf("stacks %v, want [300 700 1100]", got)
		}
	})
	t.Run("a folded hand never wins at the showdown even when it is best", func(t *testing.T) {
		gs := dealtAndPlayed(t, []int{1000, 1000, 1000}, raiseTo(25), foldMove, callMove, streetMove,
			checkMove, checkMove, streetMove, checkMove, checkMove, streetMove, checkMove, checkMove)
		toShowdown(t, gs, "2c 7d 9h Js Kd", "3s 4s", "Ah Ad", "Kh Qc")
		if w := winnersOf(gs); len(w) != 1 || w[0].PlayerIdx != 2 || w[0].Amount != 55 {
			t.Errorf("winners %+v, want seat 2 paid 55", w)
		}
	})
}
