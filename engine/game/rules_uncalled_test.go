package game

import (
	"reflect"
	"slices"
	"testing"
)

func netOf(gs *GameState, start []int) []int {
	var out []int
	for i, p := range gs.Players {
		out = append(out, p.Stack-start[i])
	}
	return out
}

func sum(xs []int) int {
	total := 0
	for _, x := range xs {
		total += x
	}
	return total
}

func TestAShortAllInAgainstTheBigBlindAloneReturnsTheBigBlindsUncalledChips(t *testing.T) {
	start := []int{8, 108, 233}
	gs := dealtAndPlayed(t, start, allInMove, foldMove)
	if gs.IsWaitingForAction() {
		t.Fatalf("seat %d is asked to act; the big blind has no option against a short all-in with nobody else left", gs.CurrentPlayerIdx)
	}
	playOut(t, gs)
	got := netOf(gs, start)
	shove, bb := got[0], got[2]
	if got[1] != -5 || sum(got) != 0 || min(shove, bb) != -8 || max(shove, bb) != 13 {
		t.Errorf("nets %v: the small blind loses its 5 and the big blind risks only the 8 the all-in covers", got)
	}
	if amount := gs.Winners[0].Amount; len(gs.Winners) != 1 || amount != 21 {
		t.Errorf("winners %+v, want one winner of the 21 chips contested", gs.Winners)
	}
	for i, p := range gs.Players {
		if p.Winnings != got[i] {
			t.Errorf("seat %d winnings %d, net %d", i, p.Winnings, got[i])
		}
	}
}

func TestAHandWonByFoldsBeforeTheFlopPaysOnlyTheMatchedChips(t *testing.T) {
	cases := []struct {
		name     string
		stacks   []int
		moves    []move
		winner   int
		amount   int
		uncalled []Uncalled
		winnings []int
	}{
		{"everybody folds to the big blind", []int{1000, 1000, 1000}, []move{foldMove, foldMove},
			2, 10, []Uncalled{{PlayerIdx: 2, Amount: 5}}, []int{0, -5, 5}},
		{"everybody folds to a big blind all-in for less than a blind", []int{1000, 1000, 7}, []move{foldMove, foldMove},
			2, 10, []Uncalled{{PlayerIdx: 2, Amount: 2}}, []int{0, -5, 5}},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			gs := dealtAndPlayed(t, c.stacks, c.moves...)
			playOut(t, gs)
			want := []Winner{{PlayerIdx: c.winner, Amount: c.amount, HandDesc: "others folded", EligiblePlayers: []int{c.winner}, PotNumber: 1}}
			if !reflect.DeepEqual(gs.Winners, want) || !reflect.DeepEqual(gs.Uncalled, c.uncalled) {
				t.Errorf("winners %+v uncalled %+v, want %+v and %+v", gs.Winners, gs.Uncalled, want, c.uncalled)
			}
			for i, p := range gs.Players {
				if p.Winnings != c.winnings[i] || p.Stack != c.stacks[i]+c.winnings[i] {
					t.Errorf("seat %d has winnings %d and stack %d, want %d and %d", i, p.Winnings, p.Stack, c.winnings[i], c.stacks[i]+c.winnings[i])
				}
			}
		})
	}
}

func TestEveryWinByFoldsAtSmallTablesPaysTheWinnerAllButItsUncalledChips(t *testing.T) {
	const most = 8
	var tables [][]int
	for a := 1; a <= most; a++ {
		for b := 1; b <= most; b++ {
			tables = append(tables, []int{a, b})
			for c := 1; c <= most; c++ {
				tables = append(tables, []int{a, b, c})
			}
		}
	}
	wins := map[int]int{}
	for _, stacks := range tables {
		gs := newTable(stacks...)
		gs.Stakes = Stakes{SmallBlind: 1, BigBlind: 3}
		if err := gs.StartHand(); err != nil {
			t.Fatal(err)
		}
		wins[len(stacks)] += walkToFoldWins(t, gs, stacks)
	}
	if wins[2] == 0 || wins[3] == 0 {
		t.Errorf("wins by folds reached by number of seats: %v", wins)
	}
}

func walkToFoldWins(t *testing.T, gs *GameState, start []int) int {
	t.Helper()
	if gs.CountActivePlayers() == 1 {
		checkFoldWin(t, gs, start)
		return 1
	}
	if !gs.IsWaitingForAction() {
		if gs.CountActiveNonAllInPlayers() <= 1 || gs.Street == StreetRiver {
			return 0
		}
		next := cloneGame(gs)
		deck := *gs.deck
		next.deck = &deck
		if err := next.AdvanceStreet(); err != nil {
			t.Fatal(err)
		}
		return walkToFoldWins(t, next, start)
	}
	wins := 0
	for _, va := range gs.GetValidActions() {
		for amount := va.MinAmount; amount <= max(va.MinAmount, va.MaxAmount); amount++ {
			next, err := gs.TryAction(Action{Type: va.Type, Amount: amount, PlayerIdx: gs.CurrentPlayerIdx})
			if err != nil {
				t.Fatal(err)
			}
			wins += walkToFoldWins(t, next, start)
		}
	}
	return wins
}

func checkFoldWin(t *testing.T, gs *GameState, start []int) {
	t.Helper()
	won := slices.IndexFunc(gs.Players, func(p Player) bool { return p.Status != PlayerFolded })
	put := gs.Players[won].TotalBetThisHand
	for i, p := range gs.Players {
		if p.TotalBetThisHand > put {
			t.Fatalf("stacks %v: seat %d folded after putting in %d, more than the %d of the winner, seat %d", start, i, p.TotalBetThisHand, put, won)
		}
	}
	total := gs.SimplifiedPotCalculation()
	if err := gs.AdvanceStreet(); err != nil {
		t.Fatal(err)
	}
	returned := 0
	for _, u := range gs.Uncalled {
		if u.PlayerIdx != won {
			t.Fatalf("stacks %v: %d chips returned to seat %d, which folded", start, u.Amount, u.PlayerIdx)
		}
		returned += u.Amount
	}
	if len(gs.Winners) != 1 || gs.Winners[0].PlayerIdx != won || gs.Winners[0].Amount != total-returned {
		t.Fatalf("stacks %v: winners %+v, want seat %d winning %d of %d with %d returned", start, gs.Winners, won, total-returned, total, returned)
	}
	for i, p := range gs.Players {
		want := start[i] - p.TotalBetThisHand
		if i == won {
			want += total
		}
		if p.Stack != want {
			t.Fatalf("stacks %v: seat %d ends with %d, want %d", start, i, p.Stack, want)
		}
	}
	if got := stacksTotal(gs); got != sum(start) {
		t.Fatalf("stacks %v: %d chips after the hand, want %d", start, got, sum(start))
	}
}
