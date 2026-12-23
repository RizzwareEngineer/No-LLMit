package game

import (
	"reflect"
	"slices"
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
		if gs.Players[1].Stack != 995 || gs.Players[2].Stack != 990 || gs.PotTotal() != 15 {
			t.Errorf("stacks %d and %d, pot %d; want 995, 990 and 15", gs.Players[1].Stack, gs.Players[2].Stack, gs.PotTotal())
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
			t.Errorf("player %d to act with %+v, want the big blind with check and raise", gs.CurrentPlayerIdx, gs.LegalActions())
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
		if want := call(10); !reflect.DeepEqual(gs.LegalActions()[1], want) {
			t.Errorf("the button is offered %+v, want %+v", gs.LegalActions()[1], want)
		}
	})
	t.Run("a hand cannot start with fewer than two seats holding chips", func(t *testing.T) {
		gs := newTable(1000, 0, 0)
		if err := gs.StartHand(); err == nil || gs.HandNumber != 0 {
			t.Errorf("a hand started with one stack: err %v, hand %d", err, gs.HandNumber)
		}
	})
}

func TestAHandTakenBackIsDealtAgainFromTheSameButton(t *testing.T) {
	cases := []struct {
		name             string
		stacks           []int
		finished, undone int
		moves            []move
		button           int
	}{
		{"the first hand of the table keeps the button that was drawn", []int{1000, 1000, 1000}, 0, 1, []move{foldMove, foldMove}, 2},
		{"a hand in the middle", []int{1000, 1000, 1000}, 2, 1, []move{raiseTo(40), foldMove, foldMove}, 1},
		{"two hands in a row", []int{1000, 1000, 1000}, 1, 2, []move{foldMove, foldMove}, 0},
		{"a hand in which a player lost everything", []int{300, 400, 500}, 1, 1, []move{allInMove, allInMove, callMove}, 0},
		{"the first hand of the table in which a player lost everything", []int{300, 400, 500}, 0, 1, []move{allInMove, allInMove, allInMove}, 2},
		{"a hand between two players", []int{1000, 1000}, 1, 1, []move{foldMove}, 0},
		{"a hand between the two players who still have chips", []int{1000, 0, 1000}, 1, 1, []move{foldMove}, 0},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			gs := newTable(c.stacks...)
			gs.ButtonIdx = len(c.stacks) - 1
			deal := func() {
				t.Helper()
				if err := gs.StartHand(); err != nil {
					t.Fatal(err)
				}
			}
			for range c.finished {
				deal()
				for gs.IsWaitingForAction() {
					play(t, gs, foldMove)
				}
				playOut(t, gs)
			}
			var want []Player
			for _, p := range gs.Players {
				want = append(want, Player{ID: p.ID, Name: p.Name, Stack: p.Stack, HandStartStack: p.Stack, Winnings: p.Winnings, HoleCards: []Card{}})
				if p.Stack == 0 {
					want[len(want)-1].Status = PlayerFolded
				}
			}
			for n := range c.undone {
				deal()
				if gs.ButtonIdx != c.button {
					t.Fatalf("hand %d is dealt with the button on seat %d, want %d", gs.HandNumber, gs.ButtonIdx, c.button)
				}
				play(t, gs, c.moves...)
				playOut(t, gs)
				broke := slices.ContainsFunc(gs.Players, func(p Player) bool { return p.HandStartStack > 0 && p.Stack == 0 })
				if broke != (c.moves[0] == allInMove) {
					t.Fatalf("a player lost everything: %v", broke)
				}
				gs.TakeBackHand()
				if !reflect.DeepEqual(gs.Players, want) || gs.ButtonIdx != c.button || gs.HandNumber != c.finished+n+1 {
					t.Errorf("hand %d taken back: button %d, players\n %+v\nwant button %d and\n %+v", gs.HandNumber, gs.ButtonIdx, gs.Players, c.button, want)
				}
				if len(gs.Pots) != 0 || gs.Uncalled != nil || len(gs.CommunityCards) != 0 || !gs.IsHandComplete() {
					t.Errorf("the hand left pots %+v, uncalled %+v, board %v, street %s", gs.Pots, gs.Uncalled, gs.CommunityCards, gs.Street)
				}
			}
			deal()
			if gs.ButtonIdx != c.button {
				t.Errorf("the next hand has the button on seat %d, want %d", gs.ButtonIdx, c.button)
			}
			for gs.IsWaitingForAction() {
				play(t, gs, foldMove)
			}
			playOut(t, gs)
			after := gs.nextSeat(c.button, func(p Player) bool { return p.Stack > 0 })
			deal()
			if gs.ButtonIdx != after {
				t.Errorf("after a hand that counts the button is on seat %d, want %d", gs.ButtonIdx, after)
			}
		})
	}
}
