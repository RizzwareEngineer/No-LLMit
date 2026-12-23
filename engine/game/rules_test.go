package game

import (
	"slices"
	"testing"
)

func newTable(stacks ...int) *GameState {
	names := []string{"A", "B", "C", "D", "E", "F"}[:len(stacks)]
	gs := NewGame(GameConfig{PlayerNames: names, StartingStack: 1000, Stakes: Stakes{SmallBlind: 5, BigBlind: 10}, Seed: 20261129})
	for i, s := range stacks {
		gs.Players[i].Stack = s
	}
	gs.ButtonIdx = 0
	return gs
}

func act(t *testing.T, gs *GameState, typ ActionType, amt int) {
	t.Helper()
	if err := gs.ProcessAction(Action{Type: typ, Amount: amt, PlayerIdx: gs.CurrentPlayerIdx}); err != nil {
		t.Fatalf("action %v %d by %d: %v", typ, amt, gs.CurrentPlayerIdx, err)
	}
}

func offers(gs *GameState, typ ActionType) bool {
	return slices.ContainsFunc(gs.LegalActions(), func(l LegalAction) bool { return typeOf(l) == typ })
}

func hand(s ...string) []Card {
	var cs []Card
	for _, x := range s {
		c, err := ParseCard(x)
		if err != nil {
			panic(err)
		}
		cs = append(cs, c)
	}
	return cs
}

func TestLoneStackWithNothingToCallIsNotAsked(t *testing.T) {
	cases := []struct {
		name                   string
		stacks                 []int
		moves                  []move
		short, other, shortMax int
		between                int
	}{
		{"a short shove folded round to the big blind", []int{1000, 1000, 1000, 7},
			[]move{allInMove, foldMove, foldMove}, 3, 2, 19, 1012},
		{"a free fold leaves one stack against an all-in", []int{1000, 1000, 30},
			[]move{raiseTo(100), callMove, callMove, streetMove, foldMove}, 2, 0, 90, 1130},
		{"a big blind all-in for less than the small blind's post", []int{1000, 1000, 3, 1000},
			[]move{foldMove, foldMove}, 2, 1, 6, 1003},
		{"heads-up, a blind posted all-in", []int{1000, 3}, nil, 1, 0, 6, 1003},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			gs := dealtAndPlayed(t, c.stacks, c.moves...)
			if gs.IsWaitingForAction() || !gs.NeedToAdvanceStreet() {
				t.Fatalf("nothing can be decided, yet player %d is offered %+v", gs.CurrentPlayerIdx, gs.LegalActions())
			}
			playOut(t, gs)
			short, other := gs.Players[c.short].Stack, gs.Players[c.other].Stack
			if short > c.shortMax || short+other != c.between || stacksTotal(gs) != sum(c.stacks) {
				t.Errorf("the short stack has %d (at most %d), %d between it and seat %d (want %d), %d chips in all (want %d)", short, c.shortMax, short+other, c.other, c.between, stacksTotal(gs), sum(c.stacks))
			}
		})
	}
}

func TestPositionNames(t *testing.T) {
	want := map[int][]string{
		2: {"BTN", "BB"},
		3: {"BTN", "SB", "BB"},
		4: {"BTN", "SB", "BB", "CO"},
		5: {"BTN", "SB", "BB", "UTG", "CO"},
		6: {"BTN", "SB", "BB", "UTG", "MP", "CO"},
		7: {"BTN", "SB", "BB", "UTG", "MP", "HJ", "CO"},
		8: {"BTN", "SB", "BB", "UTG", "UTG+1", "MP", "HJ", "CO"},
		9: {"BTN", "SB", "BB", "UTG", "UTG+1", "MP", "MP+1", "HJ", "CO"},
	}
	for n, names := range want {
		gs := NewGame(GameConfig{PlayerNames: make([]string, n), StartingStack: 1000, Stakes: Stakes{SmallBlind: 5, BigBlind: 10}})
		gs.ButtonIdx = n - 1
		for d, name := range names {
			if got := gs.PositionName((n - 1 + d) % n); got != name {
				t.Errorf("%d seats, %d from the button: %s, want %s", n, d, got, name)
			}
		}
	}
}
