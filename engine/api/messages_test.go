package api

import (
	"testing"

	"github.com/rizzwareengineer/no-LLMit/engine/game"
)

// A seat's action counts only on the street it was taken: a preflop call is not shown on the flop (the seat waits, then
// thinks) until the seat acts there.
func TestActedIsPerStreet(t *testing.T) {
	gs := game.NewGame(game.GameConfig{PlayerNames: []string{"A", "B", "C"}, StartingStack: 1000, Stakes: game.Stakes{SmallBlind: 5, BigBlind: 10}})
	if err := gs.StartHand(); err != nil {
		t.Fatal(err)
	}
	acted := func() (n int, who int) {
		for i, p := range ConvertGameState(gs).Players {
			if p.Acted {
				n, who = n+1, i
			}
		}
		return
	}
	play := func() int { // the seat on the clock checks or calls
		i := gs.CurrentPlayerIdx
		typ := game.ActionCall
		if gs.Players[i].CurrentBet == gs.CurrentBet {
			typ = game.ActionCheck
		}
		if err := gs.ProcessAction(game.Action{Type: typ, PlayerIdx: i}); err != nil {
			t.Fatal(err)
		}
		return i
	}
	if n, _ := acted(); n != 0 {
		t.Fatalf("dealt: %d seats acted, want 0 (blinds are not actions)", n)
	}
	first := play()
	if n, who := acted(); n != 1 || who != first {
		t.Fatalf("after a preflop call: %d acted (seat %d), want seat %d alone", n, who, first)
	}
	for gs.Street == game.StreetPreflop && !gs.NeedToAdvanceStreet() {
		play()
	}
	if err := gs.AdvanceStreet(); err != nil || gs.Street != game.StreetFlop {
		t.Fatalf("advance: %v, street %v", err, gs.Street)
	}
	if n, _ := acted(); n != 0 {
		t.Fatalf("on the flop before anyone acts: %d seats acted, want 0", n)
	}
	if p := ConvertGameState(gs).Players[first]; p.LastAction == "" {
		t.Fatalf("seat %d's preflop action is gone: %+v", first, p)
	}
	checked := play()
	if n, who := acted(); n != 1 || who != checked {
		t.Fatalf("after a flop check: %d acted (seat %d), want seat %d alone", n, who, checked)
	}
}

// The streamed state is the engine's: each seat's stack, bet and cards as the game holds them, and the pot every chip
// put in this hand, bets still out included (the felt draws the pot from it).
func TestStreamedStateIsTheEngines(t *testing.T) {
	gs := game.NewGame(game.GameConfig{PlayerNames: []string{"A", "B", "C"}, StartingStack: 1000, Stakes: game.Stakes{SmallBlind: 5, BigBlind: 10}})
	if err := gs.StartHand(); err != nil {
		t.Fatal(err)
	}
	i := gs.CurrentPlayerIdx
	if err := gs.ProcessAction(game.Action{Type: game.ActionRaise, Amount: 40, PlayerIdx: i}); err != nil {
		t.Fatal(err)
	}
	p := ConvertGameState(gs)
	put := 0
	for k, q := range gs.Players {
		put += q.TotalBetThisHand
		got := p.Players[k]
		if got.Stack != q.Stack || got.CurrentBet != q.CurrentBet || len(got.HoleCards) != 2 || got.HoleCards[0] != q.HoleCards[0].String() || got.HoleCards[1] != q.HoleCards[1].String() {
			t.Errorf("seat %d streamed stack %d bet %d cards %v, engine %d %d %v", k, got.Stack, got.CurrentBet, got.HoleCards, q.Stack, q.CurrentBet, q.HoleCards)
		}
	}
	if put != 55 || p.Pot != put {
		t.Errorf("streamed pot %d, engine's chips in %d (want 55: blinds 5+10 and a raise to 40)", p.Pot, put)
	}
}
