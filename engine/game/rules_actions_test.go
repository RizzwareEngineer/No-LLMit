package game

import (
	"reflect"
	"testing"
)

func fold() ValidAction      { return ValidAction{Type: ActionFold} }
func check() ValidAction     { return ValidAction{Type: ActionCheck} }
func call(n int) ValidAction { return ValidAction{Type: ActionCall, MinAmount: n} }
func raise(lo, hi int) ValidAction {
	return ValidAction{Type: ActionRaise, MinAmount: lo, MaxAmount: hi}
}
func allIn(total int) ValidAction {
	return ValidAction{Type: ActionAllIn, MinAmount: total, MaxAmount: total}
}

func TestLegalActions(t *testing.T) {
	cases := []struct {
		name   string
		stacks []int
		moves  []move
		want   []ValidAction
	}{
		{"facing the blinds the first player may fold, call the big blind, raise to twice it or go all-in",
			[]int{1000, 1000, 1000}, nil,
			[]ValidAction{fold(), call(10), raise(20, 1000), allIn(1000)}},
		{"the small blind owes the rest of the big blind",
			[]int{1000, 1000, 1000}, []move{callMove},
			[]ValidAction{fold(), call(5), raise(20, 1000), allIn(1000)}},
		{"the big blind with nothing to call may check, raise or go all-in, and folding is still offered",
			[]int{1000, 1000, 1000}, []move{callMove, callMove},
			[]ValidAction{fold(), check(), raise(20, 1000), allIn(1000)}},
		{"on a new street with no bet the first player may check, bet from one big blind or go all-in",
			[]int{1000, 1000, 1000}, []move{callMove, callMove, checkMove, streetMove},
			[]ValidAction{fold(), check(), raise(10, 990), allIn(990)}},
		{"facing a bet a player may fold, call it, raise to twice it or go all-in",
			[]int{1000, 1000, 1000}, []move{callMove, callMove, checkMove, streetMove, raiseTo(30)},
			[]ValidAction{fold(), call(30), raise(60, 990), allIn(990)}},
		{"facing a raise the minimum re-raise adds the size of that raise",
			[]int{1000, 1000, 1000}, []move{raiseTo(35)},
			[]ValidAction{fold(), call(30), raise(60, 1000), allIn(1000)}},
		{"a call that equals the stack is offered as all-in and not as a call",
			[]int{1000, 200, 1000}, []move{raiseTo(200)},
			[]ValidAction{fold(), allIn(200)}},
		{"a call that exceeds the stack is offered as all-in and not as a call",
			[]int{1000, 100, 1000}, []move{raiseTo(200)},
			[]ValidAction{fold(), allIn(100)}},
		{"a stack one chip over the call may call or go all-in but not raise",
			[]int{1000, 201, 1000}, []move{raiseTo(200)},
			[]ValidAction{fold(), call(195), allIn(201)}},
		{"a stack that covers exactly the minimum raise is offered a raise whose only size is all-in",
			[]int{20, 1000, 1000}, nil,
			[]ValidAction{fold(), call(10), raise(20, 20), allIn(20)}},
		{"a player who already acted and faces a short all-in may only call or fold",
			[]int{1000, 1000, 150}, []move{raiseTo(100), callMove, allInMove},
			[]ValidAction{fold(), call(50)}},
		{"a player who has not acted may still raise after a short all-in, by a full raise over it",
			[]int{140, 1000, 1000, 1000}, []move{raiseTo(100), allInMove},
			[]ValidAction{fold(), call(135), raise(230, 1000), allIn(1000)}},
		{"short all-ins that add up to a full raise reopen raising for a player who already acted",
			[]int{200, 1000, 1000, 1000, 150}, []move{raiseTo(100), allInMove, allInMove, foldMove, callMove},
			[]ValidAction{fold(), call(100), raise(290, 1000), allIn(1000)}},
		{"short all-ins that add up to exactly a full raise reopen raising for a player who already acted",
			[]int{190, 1000, 1000, 1000, 150}, []move{raiseTo(100), allInMove, allInMove, foldMove, callMove},
			[]ValidAction{fold(), call(90), raise(280, 1000), allIn(1000)}},
		{"short all-ins that stay under a full raise keep raising closed for a player who already acted",
			[]int{170, 1000, 1000, 1000, 150}, []move{raiseTo(100), allInMove, allInMove, foldMove, callMove},
			[]ValidAction{fold(), call(70)}},
		{"a full all-in raise reopens raising for a player who already acted",
			[]int{1000, 1000, 1000, 1000, 300}, []move{raiseTo(100), allInMove, foldMove, foldMove, callMove},
			[]ValidAction{fold(), call(200), raise(500, 1000), allIn(1000)}},
		{"an all-in raise of exactly a full raise reopens raising for a player who already acted",
			[]int{1000, 1000, 1000, 1000, 190}, []move{raiseTo(100), allInMove, foldMove, foldMove, callMove},
			[]ValidAction{fold(), call(90), raise(280, 1000), allIn(1000)}},
		{"a player who already acted and faces a short all-in may call all-in for exactly its stack",
			[]int{150, 1000, 150}, []move{raiseTo(100), callMove, allInMove},
			[]ValidAction{fold(), allIn(150)}},
		{"a player whose stack exactly matches a lone all-in may call it all-in",
			[]int{1000, 150, 150}, []move{foldMove, allInMove},
			[]ValidAction{fold(), allIn(150)}},
		{"with every opponent all-in a player may call or fold but not raise",
			[]int{1000, 1000, 300}, []move{raiseTo(100), foldMove, allInMove},
			[]ValidAction{fold(), call(200)}},
		{"covered by a lone all-in a player may fold or call all-in",
			[]int{1000, 1000, 150}, []move{allInMove, foldMove},
			[]ValidAction{fold(), allIn(150)}},
		{"an all-in opening bet below the big blind leaves the minimum raise one big blind above it",
			[]int{1000, 14, 1000}, []move{callMove, callMove, checkMove, streetMove, allInMove},
			[]ValidAction{fold(), call(4), raise(14, 990), allIn(990)}},
		{"a short all-in on a later street does not change the size of a full raise",
			[]int{1000, 1000, 50}, []move{callMove, callMove, checkMove, streetMove, raiseTo(30), allInMove},
			[]ValidAction{fold(), call(40), raise(70, 990), allIn(990)}},
		{"a full all-in raise on a later street sets the new raise size",
			[]int{1000, 1000, 110}, []move{callMove, callMove, checkMove, streetMove, raiseTo(30), allInMove},
			[]ValidAction{fold(), call(100), raise(170, 990), allIn(990)}},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			gs := dealtAndPlayed(t, c.stacks, c.moves...)
			if got := gs.GetValidActions(); !reflect.DeepEqual(got, c.want) {
				t.Errorf("player %d is offered\n %+v\nwant\n %+v", gs.CurrentPlayerIdx, got, c.want)
			}
			for _, va := range c.want {
				for _, amount := range []int{va.MinAmount, va.MaxAmount} {
					if va.Type != ActionRaise && amount != va.MinAmount {
						continue
					}
					if _, err := gs.TryAction(Action{Type: va.Type, Amount: amount, PlayerIdx: gs.CurrentPlayerIdx}); err != nil {
						t.Errorf("offered %v %d was refused: %v", va.Type, amount, err)
					}
				}
			}
		})
	}
}

func TestSeatsWithNoDecisionAreOfferedNothing(t *testing.T) {
	t.Run("a folded seat is offered nothing", func(t *testing.T) {
		gs := dealtAndPlayed(t, []int{1000, 1000, 1000}, foldMove)
		gs.CurrentPlayerIdx = 0
		if got := gs.GetValidActions(); got != nil {
			t.Errorf("folded seat offered %+v", got)
		}
	})
	t.Run("an all-in seat is offered nothing", func(t *testing.T) {
		gs := dealtAndPlayed(t, []int{1000, 1000, 1000}, allInMove)
		gs.CurrentPlayerIdx = 0
		if got := gs.GetValidActions(); got != nil {
			t.Errorf("all-in seat offered %+v", got)
		}
	})
	t.Run("an active seat with no chips is offered nothing", func(t *testing.T) {
		gs := dealtTable(t, 1000, 1000, 1000)
		gs.Players[0].Stack = 0
		if got := gs.GetValidActions(); got != nil {
			t.Errorf("seat with no chips offered %+v", got)
		}
	})
	t.Run("nobody is offered anything once the betting round is over", func(t *testing.T) {
		gs := dealtAndPlayed(t, []int{1000, 1000, 1000}, callMove, callMove, checkMove)
		if gs.CurrentPlayerIdx != -1 || gs.GetValidActions() != nil {
			t.Errorf("player %d offered %+v after the round ended", gs.CurrentPlayerIdx, gs.GetValidActions())
		}
	})
	t.Run("a seat number past the table is offered nothing", func(t *testing.T) {
		gs := dealtTable(t, 1000, 1000, 1000)
		gs.CurrentPlayerIdx = 3
		if got := gs.GetValidActions(); got != nil {
			t.Errorf("seat 3 of 3 offered %+v", got)
		}
	})
}

func TestRefusedActions(t *testing.T) {
	cases := []struct {
		name   string
		stacks []int
		moves  []move
		action func(gs *GameState) Action
	}{
		{"acting out of turn is refused", []int{1000, 1000, 1000}, nil,
			func(gs *GameState) Action { return Action{Type: ActionCall, PlayerIdx: 1} }},
		{"checking while facing a bet is refused", []int{1000, 1000, 1000}, nil,
			func(gs *GameState) Action { return Action{Type: ActionCheck, PlayerIdx: 0} }},
		{"calling with nothing to call is refused", []int{1000, 1000, 1000}, []move{callMove, callMove},
			func(gs *GameState) Action { return Action{Type: ActionCall, PlayerIdx: 2} }},
		{"a raise one chip below the minimum is refused", []int{1000, 1000, 1000}, nil,
			func(gs *GameState) Action { return Action{Type: ActionRaise, Amount: 19, PlayerIdx: 0} }},
		{"a raise to the bet already made is refused", []int{1000, 1000, 1000}, nil,
			func(gs *GameState) Action { return Action{Type: ActionRaise, Amount: 10, PlayerIdx: 0} }},
		{"a bet one chip below the big blind is refused", []int{1000, 1000, 1000}, []move{callMove, callMove, checkMove, streetMove},
			func(gs *GameState) Action { return Action{Type: ActionRaise, Amount: 9, PlayerIdx: 1} }},
		{"a re-raise one chip below the last full raise is refused", []int{1000, 1000, 1000}, []move{callMove, callMove, checkMove, streetMove, raiseTo(30), raiseTo(100)},
			func(gs *GameState) Action { return Action{Type: ActionRaise, Amount: 169, PlayerIdx: 0} }},
		{"a raise one chip above the stack is refused", []int{1000, 1000, 1000}, nil,
			func(gs *GameState) Action { return Action{Type: ActionRaise, Amount: 1001, PlayerIdx: 0} }},
		{"a re-raise after a short all-in is refused for a player who already acted", []int{1000, 1000, 150}, []move{raiseTo(100), callMove, allInMove},
			func(gs *GameState) Action { return Action{Type: ActionRaise, Amount: 400, PlayerIdx: 0} }},
		{"an all-in re-raise after a short all-in is refused for a player who already acted", []int{1000, 1000, 150}, []move{raiseTo(100), callMove, allInMove},
			func(gs *GameState) Action { return Action{Type: ActionAllIn, PlayerIdx: 0} }},
		{"a raise into opponents who are all all-in is refused", []int{1000, 1000, 300}, []move{raiseTo(100), foldMove, allInMove},
			func(gs *GameState) Action { return Action{Type: ActionRaise, Amount: 600, PlayerIdx: 0} }},
		{"an all-in raise into opponents who are all all-in is refused", []int{1000, 1000, 300}, []move{raiseTo(100), foldMove, allInMove},
			func(gs *GameState) Action { return Action{Type: ActionAllIn, PlayerIdx: 0} }},
		{"an unknown action type is refused", []int{1000, 1000, 1000}, nil,
			func(gs *GameState) Action { return Action{Type: ActionType(9), PlayerIdx: 0} }},
		{"a folded seat cannot act even when the turn points at it", []int{1000, 1000, 1000}, []move{foldMove},
			func(gs *GameState) Action { gs.CurrentPlayerIdx = 0; return Action{Type: ActionFold, PlayerIdx: 0} }},
		{"an all-in seat cannot act even when the turn points at it", []int{1000, 1000, 1000}, []move{allInMove},
			func(gs *GameState) Action { gs.CurrentPlayerIdx = 0; return Action{Type: ActionFold, PlayerIdx: 0} }},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			gs := dealtAndPlayed(t, c.stacks, c.moves...)
			a := c.action(gs)
			before := cloneGame(gs)
			if next, err := gs.TryAction(a); err == nil {
				t.Errorf("%+v was accepted: player %d now has %d", a, a.PlayerIdx, next.Players[a.PlayerIdx].Stack)
			}
			if err := gs.ProcessAction(a); err == nil {
				t.Errorf("%+v was accepted by ProcessAction", a)
			}
			if !reflect.DeepEqual(gs.Players, before.Players) || gs.CurrentBet != before.CurrentBet || gs.MinRaise != before.MinRaise || gs.CurrentPlayerIdx != before.CurrentPlayerIdx {
				t.Errorf("a refused action changed the table")
			}
		})
	}
}

func TestActionsPlayedAsAnotherMove(t *testing.T) {
	t.Run("a call for the whole stack is played as an all-in", func(t *testing.T) {
		gs := dealtAndPlayed(t, []int{1000, 200, 1000}, raiseTo(200), callMove)
		sb := gs.Players[1]
		if sb.Status != PlayerAllIn || sb.Stack != 0 || sb.CurrentBet != 200 || sb.LastAction.Type != ActionAllIn {
			t.Errorf("small blind %s with %d behind, bet %d, last %v", sb.Status, sb.Stack, sb.CurrentBet, sb.LastAction.Type)
		}
	})
	t.Run("a call for more than the stack puts in only the stack", func(t *testing.T) {
		gs := dealtAndPlayed(t, []int{1000, 100, 1000}, raiseTo(200), callMove)
		sb := gs.Players[1]
		if sb.Status != PlayerAllIn || sb.Stack != 0 || sb.TotalBetThisHand != 100 || gs.CurrentBet != 200 {
			t.Errorf("small blind %s with %d behind, put in %d; bet to call %d", sb.Status, sb.Stack, sb.TotalBetThisHand, gs.CurrentBet)
		}
	})
	t.Run("a raise for the whole stack is played as an all-in", func(t *testing.T) {
		gs := dealtAndPlayed(t, []int{300, 1000, 1000}, raiseTo(300))
		b := gs.Players[0]
		if b.Status != PlayerAllIn || b.Stack != 0 || b.LastAction.Type != ActionAllIn || gs.CurrentBet != 300 || gs.MinRaise != 290 {
			t.Errorf("button %s, last %v; bet %d, raise size %d", b.Status, b.LastAction.Type, gs.CurrentBet, gs.MinRaise)
		}
	})
	t.Run("a raise for the whole stack below a full raise is played as a short all-in", func(t *testing.T) {
		gs := dealtAndPlayed(t, []int{15, 1000, 1000}, raiseTo(15))
		if b := gs.Players[0]; b.Status != PlayerAllIn || gs.CurrentBet != 15 || gs.MinRaise != 10 {
			t.Errorf("button %s; bet %d, raise size %d; want all-in, 15 and 10", b.Status, gs.CurrentBet, gs.MinRaise)
		}
	})
	t.Run("the amount sent with an all-in is ignored and the whole stack goes in", func(t *testing.T) {
		gs := dealtAndPlayed(t, []int{1000, 1000, 1000}, move{typ: ActionAllIn, amount: 25})
		if b := gs.Players[0]; b.Stack != 0 || b.CurrentBet != 1000 || gs.CurrentBet != 1000 {
			t.Errorf("button has %d behind, bet %d; bet to call %d", b.Stack, b.CurrentBet, gs.CurrentBet)
		}
	})
	t.Run("the amount sent with a call is ignored and the call is what is owed", func(t *testing.T) {
		gs := dealtAndPlayed(t, []int{1000, 1000, 1000}, move{typ: ActionCall, amount: 500})
		if b := gs.Players[0]; b.Stack != 990 || b.CurrentBet != 10 || gs.CurrentBet != 10 {
			t.Errorf("button has %d behind, bet %d; bet to call %d", b.Stack, b.CurrentBet, gs.CurrentBet)
		}
	})
	t.Run("an all-in call for less than the bet leaves the bet to call unchanged", func(t *testing.T) {
		gs := dealtAndPlayed(t, []int{1000, 100, 1000}, raiseTo(200), allInMove)
		if gs.CurrentBet != 200 || gs.MinRaise != 190 || gs.CurrentPlayerIdx != 2 {
			t.Errorf("bet %d, raise size %d, player %d to act; want 200, 190 and the big blind", gs.CurrentBet, gs.MinRaise, gs.CurrentPlayerIdx)
		}
	})
}

func TestMinimumRaise(t *testing.T) {
	cases := []struct {
		name    string
		stacks  []int
		moves   []move
		minimum int
	}{
		{"preflop the minimum raise is to twice the big blind", []int{1000, 1000, 1000}, nil, 20},
		{"the first bet on a street must be at least the big blind", []int{1000, 1000, 1000}, []move{callMove, callMove, checkMove, streetMove}, 10},
		{"a raise must add at least the size of the last full raise", []int{1000, 1000, 1000}, []move{callMove, callMove, checkMove, streetMove, raiseTo(30), raiseTo(100)}, 170},
		{"a short all-in raises the bet but not the size of the next full raise", []int{1000, 1000, 50}, []move{callMove, callMove, checkMove, streetMove, raiseTo(30), allInMove}, 70},
		{"a new street resets the minimum bet to the big blind", []int{1000, 1000, 1000}, []move{raiseTo(100), callMove, callMove, streetMove}, 10},
		{"a raise larger than the minimum sets the new raise size", []int{1000, 1000, 1000}, []move{raiseTo(75)}, 140},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			gs := dealtAndPlayed(t, c.stacks, c.moves...)
			var offered *ValidAction
			for _, va := range gs.GetValidActions() {
				if va.Type == ActionRaise {
					offered = &va
				}
			}
			if offered == nil || offered.MinAmount != c.minimum {
				t.Fatalf("offered %+v, want a raise from %d", gs.GetValidActions(), c.minimum)
			}
			i := gs.CurrentPlayerIdx
			if _, err := gs.TryAction(Action{Type: ActionRaise, Amount: c.minimum - 1, PlayerIdx: i}); err == nil {
				t.Errorf("a raise to %d, one under the minimum, was accepted", c.minimum-1)
			}
			if _, err := gs.TryAction(Action{Type: ActionRaise, Amount: c.minimum, PlayerIdx: i}); err != nil {
				t.Errorf("a raise to the minimum %d was refused: %v", c.minimum, err)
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
	t.Run("an opening bet is recorded as a bet", func(t *testing.T) {
		gs := dealtAndPlayed(t, []int{1000, 1000, 1000}, callMove, callMove, checkMove, streetMove, raiseTo(30))
		if got := gs.Players[1].LastAction.Name(); got != "BET" {
			t.Errorf("recorded %s, want BET", got)
		}
	})
	t.Run("a raise over a bet is recorded as a raise", func(t *testing.T) {
		gs := dealtAndPlayed(t, []int{1000, 1000, 1000}, callMove, callMove, checkMove, streetMove, raiseTo(30), raiseTo(90))
		if got := gs.Players[2].LastAction.Name(); got != "RAISE" {
			t.Errorf("recorded %s, want RAISE", got)
		}
	})
	t.Run("an all-in that opens the betting is recorded as all-in, not bet", func(t *testing.T) {
		gs := dealtAndPlayed(t, []int{1000, 1000, 1000}, callMove, callMove, checkMove, streetMove, allInMove)
		if got := gs.Players[1].LastAction.Name(); got != "ALL-IN" {
			t.Errorf("recorded %s, want ALL-IN", got)
		}
	})
}
