package game

import (
	"cmp"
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

func dealtTable(t *testing.T, stacks ...int) *GameState {
	t.Helper()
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
			gs.AdvanceStreet()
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
		gs.AdvanceStreet()
	}
}

func bust(gs *GameState, seats ...int) {
	for _, s := range seats {
		gs.Players[s].Stack = 0
		gs.Players[s].Status = PlayerAllIn
	}
}

func winnersOf(gs *GameState) []Winner {
	var out []Winner
	for _, pot := range gs.Pots {
		out = append(out, pot.Winners...)
	}
	return out
}

func bets(gs *GameState) []int {
	out := make([]int, len(gs.Players))
	for i, p := range gs.Players {
		out[i] = p.CurrentBet
	}
	return out
}

func typeOf(l LegalAction) ActionType {
	return map[string]ActionType{"FOLD": ActionFold, "CHECK": ActionCheck, "CALL": ActionCall, "BET": ActionRaise, "RAISE": ActionRaise, "ALL_IN": ActionAllIn}[l.Type]
}

func smallest(l LegalAction) int { return max(l.Amount, l.Min) }

func largest(l LegalAction) int { return max(l.Amount, l.Max) }

func randomLegalAction(rng *rand.Rand, gs *GameState) Action {
	legal := gs.LegalActions()
	l := legal[rng.IntN(len(legal))]
	return Action{Type: typeOf(l), Amount: smallest(l) + rng.IntN(largest(l)-smallest(l)+1), PlayerIdx: gs.CurrentPlayerIdx}
}

func CompareHands(a, b HandResult) int { return cmp.Compare(a.HandRank, b.HandRank) }
