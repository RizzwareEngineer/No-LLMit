package game

import (
	"reflect"
	"testing"
)

func TestSidePotConstruction(t *testing.T) {
	cases := []struct {
		name string
		put  map[int]int
		live []int
		want []Pot
	}{
		{"with nobody all-in there is one pot every live seat can win",
			map[int]int{0: 100, 1: 100, 2: 100}, []int{0, 1, 2},
			[]Pot{{300, []int{0, 1, 2}}}},
		{"an all-in for less makes a main pot it can win and a side pot it cannot",
			map[int]int{0: 50, 1: 200, 2: 200}, []int{0, 1, 2},
			[]Pot{{150, []int{0, 1, 2}}, {300, []int{1, 2}}}},
		{"three all-ins for different amounts make a main pot and two side pots",
			map[int]int{0: 30, 1: 60, 2: 100, 3: 100}, []int{0, 1, 2, 3},
			[]Pot{{120, []int{0, 1, 2, 3}}, {90, []int{1, 2, 3}}, {80, []int{2, 3}}}},
		{"folded chips count toward each pot only up to what the folded seat put in",
			map[int]int{0: 100, 1: 300, 2: 300, 3: 50}, []int{0, 1, 2},
			[]Pot{{350, []int{0, 1, 2}}, {400, []int{1, 2}}}},
		{"a folded seat is never eligible for a pot it paid into",
			map[int]int{0: 200, 1: 200, 2: 200}, []int{0, 2},
			[]Pot{{600, []int{0, 2}}}},
		{"seats that put in the same amount share one level",
			map[int]int{0: 100, 1: 100, 2: 200, 3: 200}, []int{0, 1, 2, 3},
			[]Pot{{400, []int{0, 1, 2, 3}}, {200, []int{2, 3}}}},
		{"folded chips above the highest live level join the top pot",
			map[int]int{0: 100, 1: 100, 2: 300}, []int{0, 1},
			[]Pot{{500, []int{0, 1}}}},
		{"a bet nobody called makes a top pot only its maker can win",
			map[int]int{0: 100, 1: 400}, []int{0, 1},
			[]Pot{{200, []int{0, 1}}, {300, []int{1}}}},
		{"the live seats are listed by what they put in, least first",
			map[int]int{0: 300, 1: 100, 2: 200}, []int{0, 1, 2},
			[]Pot{{300, []int{1, 2, 0}}, {200, []int{2, 0}}, {100, []int{0}}}},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			if got := SplitPots(c.put, c.live); !reflect.DeepEqual(got, c.want) {
				t.Errorf("pots %+v, want %+v", got, c.want)
			}
		})
	}
	t.Run("with no live seat the chips make no pot", func(t *testing.T) {
		if got := SplitPots(map[int]int{0: 10, 1: 20}, nil); len(got) != 0 {
			t.Errorf("pots %+v, want none", got)
		}
	})
	t.Run("splitting the pots does not reorder the live seats it was given", func(t *testing.T) {
		live := []int{2, 0, 1}
		SplitPots(map[int]int{0: 10, 1: 20, 2: 30}, live)
		if !reflect.DeepEqual(live, []int{2, 0, 1}) {
			t.Errorf("live seats now %v", live)
		}
	})
}

func winnersAre(byPot ...[]int) func([]Player, []Card, []int) []int {
	next := 0
	return func(_ []Player, _ []Card, _ []int) []int {
		w := byPot[next]
		next++
		return append([]int{}, w...)
	}
}

func TestPotPayouts(t *testing.T) {
	cases := []struct {
		name      string
		button    int
		pots      []Pot
		winners   [][]int
		wantGain  []int
		wantPaid  []Winner
		contested int
	}{
		{"a pot with one winner pays the winner all of it", 0,
			[]Pot{{30, []int{0, 1, 2}}}, [][]int{{1}},
			[]int{0, 30, 0}, []Winner{{PlayerIdx: 1, Amount: 30, EligiblePlayers: []int{0, 1, 2}, PotNumber: 1}}, 1},
		{"a split pot is shared equally between the winners", 0,
			[]Pot{{30, []int{0, 1, 2}}}, [][]int{{1, 2}},
			[]int{0, 15, 15}, nil, 1},
		{"the odd chip goes to the first winner left of the button", 0,
			[]Pot{{21, []int{0, 1, 2}}}, [][]int{{0, 2}},
			[]int{10, 0, 11}, nil, 1},
		{"the odd chip goes left of the button even when the button is a winner", 0,
			[]Pot{{21, []int{0, 1, 2}}}, [][]int{{0, 1}},
			[]int{10, 11, 0}, nil, 1},
		{"the odd chip goes to the first winner left of a button on a later seat", 1,
			[]Pot{{21, []int{0, 1, 2}}}, [][]int{{0, 2}},
			[]int{10, 0, 11}, nil, 1},
		{"the odd chip goes round the table past the last seat", 2,
			[]Pot{{21, []int{0, 1, 2}}}, [][]int{{2, 1}},
			[]int{0, 11, 10}, nil, 1},
		{"every odd chip of a three-way split goes to the first winner left of the button", 0,
			[]Pot{{32, []int{0, 1, 2}}}, [][]int{{0, 1, 2}},
			[]int{10, 12, 10}, nil, 1},
		{"each side pot is paid to its own winners", 0,
			[]Pot{{300, []int{0, 1, 2}}, {200, []int{1, 2}}}, [][]int{{0}, {1, 2}},
			[]int{300, 100, 100}, nil, 2},
		{"an uncalled bet is returned to the player who made it and is not a win", 0,
			[]Pot{{200, []int{0, 1}}, {300, []int{1}}}, [][]int{{0}},
			[]int{200, 300, 0}, []Winner{{PlayerIdx: 0, Amount: 200, EligiblePlayers: []int{0, 1}, PotNumber: 1}}, 1},
		{"a pot with no eligible seat is skipped", 0,
			[]Pot{{0, nil}, {30, []int{0, 1}}}, [][]int{{0}},
			[]int{30, 0, 0}, nil, 1},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			gs := newTable(1000, 1000, 1000)
			gs.ButtonIdx = c.button
			gs.Pots = c.pots
			paid := gs.awardPots(nil, winnersAre(c.winners...))
			for i, p := range gs.Players {
				if got := p.Stack - 1000; got != c.wantGain[i] {
					t.Errorf("seat %d gained %d, want %d", i, got, c.wantGain[i])
				}
			}
			if c.wantPaid != nil && !reflect.DeepEqual(paid, c.wantPaid) {
				t.Errorf("winners %+v, want %+v", paid, c.wantPaid)
			}
			if last := paid[len(paid)-1].PotNumber; last != c.contested {
				t.Errorf("last pot number %d, want %d contested pots", last, c.contested)
			}
		})
	}
	t.Run("winnings record each seat's profit and add up to zero", func(t *testing.T) {
		gs := newTable(1000, 1000, 1000)
		for i, put := range []int{100, 250, 250} {
			gs.Players[i].TotalBetThisHand = put
			gs.Players[i].Stack -= put
		}
		gs.Pots = []Pot{{300, []int{0, 1, 2}}, {300, []int{1, 2}}}
		gs.awardPots(nil, winnersAre([]int{0}, []int{2}))
		got := []int{gs.Players[0].Winnings, gs.Players[1].Winnings, gs.Players[2].Winnings}
		if want := []int{200, -250, 50}; !reflect.DeepEqual(got, want) {
			t.Errorf("winnings %v, want %v", got, want)
		}
	})
	t.Run("everyone else folding pays the last player the whole pot without judging any hand", func(t *testing.T) {
		gs := dealtAndPlayed(t, []int{1000, 1000, 1000}, raiseTo(40), callMove, foldMove, streetMove, foldMove)
		play(t, gs, streetMove)
		w := gs.Winners
		if len(w) != 1 || w[0].PlayerIdx != 0 || w[0].Amount != 90 || w[0].HandDesc != "others folded" || !gs.IsHandComplete() {
			t.Fatalf("winners %+v, complete %v", w, gs.IsHandComplete())
		}
		got := []int{gs.Players[0].Winnings, gs.Players[1].Winnings, gs.Players[2].Winnings}
		if want := []int{50, -40, -10}; !reflect.DeepEqual(got, want) || gs.Players[0].Stack != 1050 {
			t.Errorf("winnings %v, want %v; winner's stack %d, want 1050", got, want, gs.Players[0].Stack)
		}
	})
	t.Run("a pot is paid only to the best hand among the seats eligible for it", func(t *testing.T) {
		gs := newTable(1000, 1000, 1000)
		gs.Players[0].HoleCards = hand("As", "Ah")
		gs.Players[1].HoleCards = hand("2c", "7d")
		gs.Players[2].HoleCards = hand("3c", "8d")
		board := hand("Kd", "Qs", "9h", "4c", "5s")
		if got := findWinners(gs.Players, board, []int{1, 2}); !reflect.DeepEqual(got, []int{2}) {
			t.Errorf("winners %v, want seat 2 alone: seat 0 holds aces but cannot win this pot", got)
		}
	})
	t.Run("a folded seat never wins a pot even with the best hand", func(t *testing.T) {
		gs := newTable(1000, 1000, 1000)
		gs.Players[0].HoleCards = hand("As", "Ah")
		gs.Players[0].Status = PlayerFolded
		gs.Players[1].HoleCards = hand("2c", "7d")
		gs.Players[2].HoleCards = hand("3c", "8d")
		board := hand("Kd", "Qs", "9h", "4c", "5s")
		if got := findWinners(gs.Players, board, []int{0, 1, 2}); !reflect.DeepEqual(got, []int{2}) {
			t.Errorf("winners %v, want seat 2", got)
		}
		if got := findWinners(gs.Players, board, []int{0}); got != nil {
			t.Errorf("a pot only a folded seat could win was paid to %v", got)
		}
		if got := findWinners(gs.Players, board, nil); got != nil {
			t.Errorf("a pot with no eligible seat was paid to %v", got)
		}
	})
	t.Run("an all-in for more than the caller has gets the uncalled chips back after the run-out", func(t *testing.T) {
		gs := dealtAndPlayed(t, []int{1000, 300}, allInMove, callMove)
		playOut(t, gs)
		if total := stacksTotal(gs); total != 1300 || gs.Players[0].Stack < 700 {
			t.Errorf("%d chips on the table (1300), the big stack has %d (at least its uncalled 700)", total, gs.Players[0].Stack)
		}
	})
}
