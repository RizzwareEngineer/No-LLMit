package game

import (
	"reflect"
	"slices"
	"testing"
)

func fold() LegalAction            { return LegalAction{Type: "FOLD"} }
func check() LegalAction           { return LegalAction{Type: "CHECK"} }
func call(n int) LegalAction       { return LegalAction{Type: "CALL", Amount: n} }
func bet(lo, hi int) LegalAction   { return LegalAction{Type: "BET", Min: lo, Max: hi} }
func raise(lo, hi int) LegalAction { return LegalAction{Type: "RAISE", Min: lo, Max: hi} }
func allIn(total int) LegalAction  { return LegalAction{Type: "ALL_IN", Amount: total} }

func TestLegalActions(t *testing.T) {
	cases := []struct {
		name   string
		stacks []int
		moves  []move
		want   []LegalAction
	}{
		{"facing the blinds the first player may fold, call the big blind, raise to twice it or go all-in",
			[]int{1000, 1000, 1000}, nil,
			[]LegalAction{fold(), call(10), raise(20, 1000), allIn(1000)}},
		{"the small blind owes the rest of the big blind",
			[]int{1000, 1000, 1000}, []move{callMove},
			[]LegalAction{fold(), call(5), raise(20, 1000), allIn(1000)}},
		{"the big blind with nothing to call may check, raise or go all-in, and folding is still offered",
			[]int{1000, 1000, 1000}, []move{callMove, callMove},
			[]LegalAction{fold(), check(), raise(20, 1000), allIn(1000)}},
		{"on a new street with no bet the first player may check, bet from one big blind or go all-in",
			[]int{1000, 1000, 1000}, []move{callMove, callMove, checkMove, streetMove},
			[]LegalAction{fold(), check(), bet(10, 990), allIn(990)}},
		{"facing a bet a player may fold, call it, raise to twice it or go all-in",
			[]int{1000, 1000, 1000}, []move{callMove, callMove, checkMove, streetMove, raiseTo(30)},
			[]LegalAction{fold(), call(30), raise(60, 990), allIn(990)}},
		{"facing a raise the minimum re-raise adds the size of that raise",
			[]int{1000, 1000, 1000}, []move{raiseTo(35)},
			[]LegalAction{fold(), call(30), raise(60, 1000), allIn(1000)}},
		{"a call that equals the stack is offered as a call for the whole stack and as all-in",
			[]int{1000, 200, 1000}, []move{raiseTo(200)},
			[]LegalAction{fold(), call(195), allIn(200)}},
		{"a call that exceeds the stack is offered as a call for the whole stack and as all-in",
			[]int{1000, 100, 1000}, []move{raiseTo(200)},
			[]LegalAction{fold(), call(95), allIn(100)}},
		{"a stack one chip over the call may call or go all-in but not raise",
			[]int{1000, 201, 1000}, []move{raiseTo(200)},
			[]LegalAction{fold(), call(195), allIn(201)}},
		{"a stack that covers exactly the minimum raise is offered a raise whose only size is all-in",
			[]int{20, 1000, 1000}, nil,
			[]LegalAction{fold(), call(10), raise(20, 20), allIn(20)}},
		{"a player who already acted and faces a short all-in may only call or fold",
			[]int{1000, 1000, 150}, []move{raiseTo(100), callMove, allInMove},
			[]LegalAction{fold(), call(50)}},
		{"a player who has not acted may still raise after a short all-in, by a full raise over it",
			[]int{140, 1000, 1000, 1000}, []move{raiseTo(100), allInMove},
			[]LegalAction{fold(), call(135), raise(230, 1000), allIn(1000)}},
		{"short all-ins that add up to a full raise reopen raising for a player who already acted",
			[]int{200, 1000, 1000, 1000, 150}, []move{raiseTo(100), allInMove, allInMove, foldMove, callMove},
			[]LegalAction{fold(), call(100), raise(290, 1000), allIn(1000)}},
		{"short all-ins that add up to exactly a full raise reopen raising for a player who already acted",
			[]int{190, 1000, 1000, 1000, 150}, []move{raiseTo(100), allInMove, allInMove, foldMove, callMove},
			[]LegalAction{fold(), call(90), raise(280, 1000), allIn(1000)}},
		{"short all-ins that stay under a full raise keep raising closed for a player who already acted",
			[]int{170, 1000, 1000, 1000, 150}, []move{raiseTo(100), allInMove, allInMove, foldMove, callMove},
			[]LegalAction{fold(), call(70)}},
		{"a full all-in raise reopens raising for a player who already acted",
			[]int{1000, 1000, 1000, 1000, 300}, []move{raiseTo(100), allInMove, foldMove, foldMove, callMove},
			[]LegalAction{fold(), call(200), raise(500, 1000), allIn(1000)}},
		{"an all-in raise of exactly a full raise reopens raising for a player who already acted",
			[]int{1000, 1000, 1000, 1000, 190}, []move{raiseTo(100), allInMove, foldMove, foldMove, callMove},
			[]LegalAction{fold(), call(90), raise(280, 1000), allIn(1000)}},
		{"a player who already acted and faces a short all-in may call all-in for exactly its stack",
			[]int{150, 1000, 150}, []move{raiseTo(100), callMove, allInMove},
			[]LegalAction{fold(), call(50), allIn(150)}},
		{"a player whose stack exactly matches a lone all-in may call it all-in",
			[]int{1000, 150, 150}, []move{foldMove, allInMove},
			[]LegalAction{fold(), call(140), allIn(150)}},
		{"with every opponent all-in a player may call or fold but not raise",
			[]int{1000, 1000, 300}, []move{raiseTo(100), foldMove, allInMove},
			[]LegalAction{fold(), call(200)}},
		{"covered by a lone all-in a player may fold or call all-in",
			[]int{1000, 1000, 150}, []move{allInMove, foldMove},
			[]LegalAction{fold(), call(140), allIn(150)}},
		{"an all-in opening bet below the big blind leaves the minimum raise one big blind above it",
			[]int{1000, 14, 1000}, []move{callMove, callMove, checkMove, streetMove, allInMove},
			[]LegalAction{fold(), call(4), raise(14, 990), allIn(990)}},
		{"a short all-in on a later street does not change the size of a full raise",
			[]int{1000, 1000, 50}, []move{callMove, callMove, checkMove, streetMove, raiseTo(30), allInMove},
			[]LegalAction{fold(), call(40), raise(70, 990), allIn(990)}},
		{"a full all-in raise on a later street sets the new raise size",
			[]int{1000, 1000, 110}, []move{callMove, callMove, checkMove, streetMove, raiseTo(30), allInMove},
			[]LegalAction{fold(), call(100), raise(170, 990), allIn(990)}},
		{"a full raise after a short all-in reopens raising for a player the short all-in closed",
			[]int{140, 1000, 1000, 1000}, []move{raiseTo(100), allInMove, raiseTo(400), foldMove},
			[]LegalAction{fold(), call(300), raise(660, 1000), allIn(1000)}},
		{"an all-in call for less than the bet leaves the bet to call unchanged",
			[]int{1000, 100, 1000}, []move{raiseTo(200), allInMove},
			[]LegalAction{fold(), call(190), raise(390, 1000), allIn(1000)}},
		{"a big blind all-in for more than the small blind's post still leaves the small blind a call",
			[]int{1000, 1000, 8, 1000}, []move{foldMove, foldMove},
			[]LegalAction{fold(), call(5)}},
		{"heads-up the big blind facing the small blind's all-in may fold or call all-in",
			[]int{1000, 1000}, []move{allInMove},
			[]LegalAction{fold(), call(990), allIn(1000)}},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			gs := dealtAndPlayed(t, c.stacks, c.moves...)
			if got := gs.LegalActions(); !reflect.DeepEqual(got, c.want) {
				t.Errorf("player %d is offered\n %+v\nwant\n %+v", gs.CurrentPlayerIdx, got, c.want)
			}
			for _, l := range c.want {
				for _, amount := range []int{smallest(l), largest(l)} {
					if _, err := gs.TryAction(Action{Type: typeOf(l), Amount: amount, PlayerIdx: gs.CurrentPlayerIdx}); err != nil {
						t.Errorf("offered %s %d was refused: %v", l.Type, amount, err)
					}
				}
			}
			for _, typ := range []ActionType{ActionRaise, ActionAllIn} {
				if slices.ContainsFunc(c.want, func(l LegalAction) bool { return typeOf(l) == typ }) {
					continue
				}
				if _, err := gs.TryAction(Action{Type: typ, Amount: gs.CurrentBet + gs.MinRaise, PlayerIdx: gs.CurrentPlayerIdx}); err == nil {
					t.Errorf("%v is not offered but was accepted", typ)
				}
			}
		})
	}
}

func TestTwoMovesTriedFromOneHandDoNotOverwriteEachOther(t *testing.T) {
	gs := dealtAndPlayed(t, []int{1000, 1000, 1000}, callMove)
	raised, err := gs.TryAction(Action{Type: ActionRaise, Amount: 40, PlayerIdx: gs.CurrentPlayerIdx})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := gs.TryAction(Action{Type: ActionFold, PlayerIdx: gs.CurrentPlayerIdx}); err != nil {
		t.Fatal(err)
	}
	if last := raised.Moves[len(raised.Moves)-1]; last.Name != "RAISE" || last.Amount != 40 {
		t.Errorf("after a fold is tried, the hand with the raise ends in %s %d", last.Name, last.Amount)
	}
}

func TestActionsPlayedAsAnotherMove(t *testing.T) {
	t.Run("a call for the whole stack is played as an all-in", func(t *testing.T) {
		gs := dealtAndPlayed(t, []int{1000, 200, 1000}, raiseTo(200), callMove)
		sb := gs.Players[1]
		if sb.Status != PlayerAllIn || sb.Stack != 0 || sb.CurrentBet != 200 || sb.LastMove.Name != "ALL_IN" {
			t.Errorf("small blind %s with %d behind, bet %d, last %v", sb.Status, sb.Stack, sb.CurrentBet, sb.LastMove.Name)
		}
	})
	t.Run("the call and the all-in listed for a covered stack play the same move", func(t *testing.T) {
		gs := dealtAndPlayed(t, []int{1000, 200, 1000}, raiseTo(200))
		byCall, byAllIn := cloneGame(gs), cloneGame(gs)
		play(t, byCall, callMove)
		play(t, byAllIn, allInMove)
		if !reflect.DeepEqual(byCall.Players, byAllIn.Players) || byCall.Players[1].Status != PlayerAllIn {
			t.Errorf("the call left %+v, the all-in left %+v", byCall.Players[1], byAllIn.Players[1])
		}
	})
	t.Run("a call for more than the stack puts in only the stack", func(t *testing.T) {
		gs := dealtAndPlayed(t, []int{1000, 100, 1000}, raiseTo(200), callMove)
		sb := gs.Players[1]
		if sb.Status != PlayerAllIn || sb.Stack != 0 || sb.TotalBetThisHand != 100 || gs.CurrentBet != 200 {
			t.Errorf("small blind %s with %d behind, put in %d; bet to call %d", sb.Status, sb.Stack, sb.TotalBetThisHand, gs.CurrentBet)
		}
	})
	t.Run("the amount sent with an all-in is ignored and the whole stack goes in", func(t *testing.T) {
		gs := dealtAndPlayed(t, []int{1000, 1000, 1000}, move{typ: ActionAllIn, amount: 25})
		if b := gs.Players[0]; b.Stack != 0 || b.CurrentBet != 1000 || gs.CurrentBet != 1000 {
			t.Errorf("button has %d behind, bet %d; bet to call %d", b.Stack, b.CurrentBet, gs.CurrentBet)
		}
	})
	t.Run("a raise to the whole stack for less than a full raise is played as the all-in", func(t *testing.T) {
		gs := dealtAndPlayed(t, []int{15, 1000, 1000}, raiseTo(15))
		if b := gs.Players[0]; b.Status != PlayerAllIn || b.Stack != 0 || b.CurrentBet != 15 || b.LastMove.Name != "ALL_IN" || gs.CurrentBet != 15 || gs.MinRaise != 10 {
			t.Errorf("button %s with %d behind, bet %d, last %v; bet to call %d, minimum raise %d", b.Status, b.Stack, b.CurrentBet, b.LastMove.Name, gs.CurrentBet, gs.MinRaise)
		}
	})
	t.Run("the amount sent with a call is ignored and the call is what is owed", func(t *testing.T) {
		gs := dealtAndPlayed(t, []int{1000, 1000, 1000}, move{typ: ActionCall, amount: 500})
		if b := gs.Players[0]; b.Stack != 990 || b.CurrentBet != 10 || gs.CurrentBet != 10 {
			t.Errorf("button has %d behind, bet %d; bet to call %d", b.Stack, b.CurrentBet, gs.CurrentBet)
		}
	})
}

func TestRefusedMovesSayWhy(t *testing.T) {
	cases := []struct {
		name   string
		stacks []int
		moves  []move
		next   move
		want   string
	}{
		{"a check that owes chips", []int{1000, 1000, 1000}, nil, checkMove,
			"cannot check, must call 10"},
		{"a call with nothing owed", []int{1000, 1000, 1000}, []move{callMove, callMove}, callMove,
			"nothing to call, use check"},
		{"a raise under the smallest raise", []int{1000, 1000, 1000}, nil, raiseTo(19),
			"raise must be at least 10 (minimum raise), you raised 9"},
		{"a raise for more than the stack", []int{1000, 1000, 1000}, nil, raiseTo(1001),
			"not enough chips: need 1001, have 1000"},
		{"a raise both too small and for more than the stack", []int{15, 1000, 1000}, nil, raiseTo(16),
			"not enough chips: need 16, have 15"},
		{"a raise closed by a short all-in", []int{1000, 30, 1000}, []move{raiseTo(25), allInMove, callMove}, raiseTo(100),
			"an all-in for less than a full raise does not reopen raising; call or fold"},
		{"a raise closed by a short all-in that nobody could answer either", []int{1000, 30, 1000}, []move{raiseTo(25), allInMove, foldMove}, raiseTo(100),
			"an all-in for less than a full raise does not reopen raising; call or fold"},
		{"a raise that nobody can answer", []int{1000, 1000, 1000}, []move{foldMove, allInMove}, raiseTo(1000),
			"no opponent can answer a raise; call or fold"},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			gs := dealtAndPlayed(t, c.stacks, c.moves...)
			err := gs.ProcessAction(Action{Type: c.next.typ, Amount: c.next.amount, PlayerIdx: gs.CurrentPlayerIdx})
			if err == nil || err.Error() != c.want {
				t.Errorf("refused with %v, want %q", err, c.want)
			}
		})
	}
}

func TestRaiseName(t *testing.T) {
	cases := []struct {
		name   string
		stacks []int
		moves  []move
		want   string
	}{
		{"preflop a sized move is a raise because the blinds are the bet", []int{1000, 1000, 1000}, nil, "RAISE"},
		{"preflop with the big blind posted all-in for less a sized move is still a raise", []int{1000, 1000, 3}, nil, "RAISE"},
		{"on a new street the first sized move is a bet", []int{1000, 1000, 1000}, []move{callMove, callMove, checkMove, streetMove}, "BET"},
		{"after a check the first sized move is still a bet", []int{1000, 1000, 1000}, []move{callMove, callMove, checkMove, streetMove, checkMove}, "BET"},
		{"after a bet the next sized move is a raise", []int{1000, 1000, 1000}, []move{callMove, callMove, checkMove, streetMove, raiseTo(30)}, "RAISE"},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			if got := dealtAndPlayed(t, c.stacks, c.moves...).RaiseName(); got != c.want {
				t.Errorf("RaiseName %s, want %s", got, c.want)
			}
		})
	}
	t.Run("a sized move that opens a street is recorded as a bet and the next one as a raise", func(t *testing.T) {
		gs := dealtAndPlayed(t, []int{1000, 1000, 1000}, callMove, callMove, checkMove, streetMove, raiseTo(30), raiseTo(60))
		if got := []string{gs.Players[1].LastMove.Name, gs.Players[2].LastMove.Name}; got[0] != "BET" || got[1] != "RAISE" {
			t.Errorf("recorded %v, want [BET RAISE]", got)
		}
	})
	t.Run("an all-in that opens the betting is recorded as all-in, not bet", func(t *testing.T) {
		gs := dealtAndPlayed(t, []int{1000, 1000, 1000}, callMove, callMove, checkMove, streetMove, allInMove)
		if got := gs.Players[1].LastMove.Name; got != "ALL_IN" {
			t.Errorf("recorded %s, want ALL_IN", got)
		}
	})
}
