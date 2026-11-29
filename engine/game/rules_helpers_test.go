package game

import (
	"math/rand/v2"
	"slices"
	"testing"
)

type move struct {
	typ    ActionType
	amount int
}

const nextStreet ActionType = -1

var (
	foldMove   = move{typ: ActionFold}
	checkMove  = move{typ: ActionCheck}
	callMove   = move{typ: ActionCall}
	allInMove  = move{typ: ActionAllIn}
	streetMove = move{typ: nextStreet}
)

func raiseTo(total int) move { return move{typ: ActionRaise, amount: total} }

func seedDeck(t *testing.T) {
	t.Helper()
	t.Setenv("FIXTURE_SEED", "20261129")
}

func dealtTable(t *testing.T, stacks ...int) *GameState {
	t.Helper()
	seedDeck(t)
	gs := newTable(stacks...)
	if err := gs.StartHand(); err != nil {
		t.Fatal(err)
	}
	return gs
}

func play(t *testing.T, gs *GameState, moves ...move) {
	t.Helper()
	for _, m := range moves {
		if m.typ == nextStreet {
			if err := gs.AdvanceStreet(); err != nil {
				t.Fatal(err)
			}
			continue
		}
		act(t, gs, m.typ, m.amount)
	}
}

func dealtAndPlayed(t *testing.T, stacks []int, moves ...move) *GameState {
	t.Helper()
	gs := dealtTable(t, stacks...)
	play(t, gs, moves...)
	return gs
}

func cloneGame(gs *GameState) *GameState {
	c := *gs
	c.Players = slices.Clone(gs.Players)
	for i := range c.Players {
		c.Players[i].HoleCards = slices.Clone(gs.Players[i].HoleCards)
	}
	c.CommunityCards = slices.Clone(gs.CommunityCards)
	c.LLMActionsThisHand = slices.Clone(gs.LLMActionsThisHand)
	return &c
}

func chipsInPlay(gs *GameState) int {
	n := 0
	for _, p := range gs.Players {
		n += p.Stack + p.TotalBetThisHand
	}
	return n
}

func stacksTotal(gs *GameState) int {
	n := 0
	for _, p := range gs.Players {
		n += p.Stack
	}
	return n
}

func playOut(t *testing.T, gs *GameState) {
	t.Helper()
	for steps := 0; !gs.IsHandComplete(); steps++ {
		if steps > 50 {
			t.Fatalf("the hand did not end: street %s, player %d to act", gs.Street, gs.CurrentPlayerIdx)
		}
		if gs.IsWaitingForAction() {
			t.Fatalf("player %d was asked to act during a run-out", gs.CurrentPlayerIdx)
		}
		if err := gs.AdvanceStreet(); err != nil {
			t.Fatal(err)
		}
	}
}

func foldToOne(t *testing.T, gs *GameState) {
	t.Helper()
	for gs.IsWaitingForAction() {
		act(t, gs, ActionFold, 0)
	}
	playOut(t, gs)
}

func bust(gs *GameState, seats ...int) {
	for _, s := range seats {
		gs.Players[s].Stack = 0
		gs.Players[s].Status = PlayerAllIn
	}
}

func bets(gs *GameState) []int {
	out := make([]int, len(gs.Players))
	for i, p := range gs.Players {
		out[i] = p.CurrentBet
	}
	return out
}

func randomLegalAction(rng *rand.Rand, gs *GameState) Action {
	valid := gs.GetValidActions()
	va := valid[rng.IntN(len(valid))]
	amount := va.MinAmount
	if va.MaxAmount > va.MinAmount {
		amount += rng.IntN(va.MaxAmount - va.MinAmount + 1)
	}
	return Action{Type: va.Type, Amount: amount, PlayerIdx: gs.CurrentPlayerIdx}
}

func nextSeatWithChips(gs *GameState, from int) int {
	n := len(gs.Players)
	for i := 1; i <= n; i++ {
		if s := (from + i) % n; gs.Players[s].Stack > 0 {
			return s
		}
	}
	return -1
}
