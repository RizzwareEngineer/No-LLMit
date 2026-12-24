package game

import (
	"reflect"
	"testing"
)

func TestSidePotConstruction(t *testing.T) {
	cases := []struct {
		name     string
		put      map[int]int
		live     []int
		want     []Pot
		uncalled []Uncalled
	}{
		{"with nobody all-in there is one pot every live seat can win",
			map[int]int{0: 100, 1: 100, 2: 100}, []int{0, 1, 2},
			[]Pot{{Amount: 300, EligiblePlayers: []int{0, 1, 2}}}, nil},
		{"an all-in for less makes a main pot it can win and a side pot it cannot",
			map[int]int{0: 50, 1: 200, 2: 200}, []int{0, 1, 2},
			[]Pot{{Amount: 150, EligiblePlayers: []int{0, 1, 2}}, {Amount: 300, EligiblePlayers: []int{1, 2}}}, nil},
		{"three all-ins for different amounts make a main pot and two side pots",
			map[int]int{0: 30, 1: 60, 2: 100, 3: 100}, []int{0, 1, 2, 3},
			[]Pot{{Amount: 120, EligiblePlayers: []int{0, 1, 2, 3}}, {Amount: 90, EligiblePlayers: []int{1, 2, 3}}, {Amount: 80, EligiblePlayers: []int{2, 3}}}, nil},
		{"folded chips count toward each pot only up to what the folded seat put in",
			map[int]int{0: 100, 1: 300, 2: 300, 3: 50}, []int{0, 1, 2},
			[]Pot{{Amount: 350, EligiblePlayers: []int{0, 1, 2}}, {Amount: 400, EligiblePlayers: []int{1, 2}}}, nil},
		{"a folded seat is never eligible for a pot it paid into",
			map[int]int{0: 200, 1: 200, 2: 200}, []int{0, 2},
			[]Pot{{Amount: 600, EligiblePlayers: []int{0, 2}}}, nil},
		{"seats that put in the same amount share one level",
			map[int]int{0: 100, 1: 100, 2: 200, 3: 200}, []int{0, 1, 2, 3},
			[]Pot{{Amount: 400, EligiblePlayers: []int{0, 1, 2, 3}}, {Amount: 200, EligiblePlayers: []int{2, 3}}}, nil},
		{"folded chips above the highest live level join the top pot",
			map[int]int{0: 100, 1: 100, 2: 300}, []int{0, 1},
			[]Pot{{Amount: 500, EligiblePlayers: []int{0, 1}}}, nil},
		{"a bet nobody called is returned to its maker and is in no pot",
			map[int]int{0: 100, 1: 400}, []int{0, 1},
			[]Pot{{Amount: 200, EligiblePlayers: []int{0, 1}}}, []Uncalled{{PlayerIdx: 1, Amount: 300}}},
		{"chips a folded seat matched above every other live seat make a side pot only the seat that bet them can win",
			map[int]int{0: 100, 1: 700, 2: 300}, []int{0, 1},
			[]Pot{{Amount: 300, EligiblePlayers: []int{0, 1}}, {Amount: 400, EligiblePlayers: []int{1}}}, []Uncalled{{PlayerIdx: 1, Amount: 400}}},
		{"the live seats are listed by what they put in, least first",
			map[int]int{0: 300, 1: 100, 2: 200}, []int{0, 1, 2},
			[]Pot{{Amount: 300, EligiblePlayers: []int{1, 2, 0}}, {Amount: 200, EligiblePlayers: []int{2, 0}}}, []Uncalled{{PlayerIdx: 0, Amount: 100}}},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			pots, uncalled := SplitPots(c.put, c.live)
			if !reflect.DeepEqual(pots, c.want) || !reflect.DeepEqual(uncalled, c.uncalled) {
				t.Errorf("pots %+v uncalled %+v, want %+v and %+v", pots, uncalled, c.want, c.uncalled)
			}
		})
	}

	t.Run("splitting the pots does not reorder the live seats it was given", func(t *testing.T) {
		live := []int{2, 0, 1}
		SplitPots(map[int]int{0: 10, 1: 20, 2: 30}, live)
		if !reflect.DeepEqual(live, []int{2, 0, 1}) {
			t.Errorf("live seats now %v", live)
		}
	})
}

func winnersAre(byPot ...[]int) []int {
	ranks := make([]int, 3)
	for pot, winners := range byPot {
		for _, seat := range winners {
			ranks[seat] = max(ranks[seat], len(byPot)-pot)
		}
	}
	return ranks
}

func TestPotPayouts(t *testing.T) {
	cases := []struct {
		name     string
		button   int
		pots     []Pot
		uncalled []Uncalled
		winners  [][]int
		wantGain []int
		wantPaid [][]Winner
		potsPaid int
	}{
		{"a pot with one winner pays the winner all of it", 0,
			[]Pot{{Amount: 30, EligiblePlayers: []int{0, 1, 2}}}, nil, [][]int{{1}},
			[]int{0, 30, 0}, [][]Winner{{{PlayerIdx: 1, Amount: 30}}}, 1},
		{"a split pot is shared equally between the winners", 0,
			[]Pot{{Amount: 30, EligiblePlayers: []int{0, 1, 2}}}, nil, [][]int{{1, 2}},
			[]int{0, 15, 15}, nil, 1},
		{"the odd chip goes to the first winner left of the button", 0,
			[]Pot{{Amount: 21, EligiblePlayers: []int{0, 1, 2}}}, nil, [][]int{{0, 2}},
			[]int{10, 0, 11}, nil, 1},
		{"the odd chip goes left of the button even when the button is a winner", 0,
			[]Pot{{Amount: 21, EligiblePlayers: []int{0, 1, 2}}}, nil, [][]int{{0, 1}},
			[]int{10, 11, 0}, nil, 1},
		{"the odd chip goes to the first winner left of a button on a later seat", 1,
			[]Pot{{Amount: 21, EligiblePlayers: []int{0, 1, 2}}}, nil, [][]int{{0, 2}},
			[]int{10, 0, 11}, nil, 1},
		{"the odd chip goes round the table past the last seat", 2,
			[]Pot{{Amount: 21, EligiblePlayers: []int{0, 1, 2}}}, nil, [][]int{{2, 1}},
			[]int{0, 11, 10}, nil, 1},
		{"no winner of a three-way split gets more than one odd chip, the first two left of the button get one each", 0,
			[]Pot{{Amount: 35, EligiblePlayers: []int{0, 1, 2}}}, nil, [][]int{{0, 1, 2}},
			[]int{11, 12, 12}, nil, 1},
		{"each side pot is paid to its own winners", 0,
			[]Pot{{Amount: 300, EligiblePlayers: []int{0, 1, 2}}, {Amount: 200, EligiblePlayers: []int{1, 2}}}, nil, [][]int{{0}, {1, 2}},
			[]int{300, 100, 100}, nil, 2},
		{"an uncalled bet is returned to the player who made it and is not a win", 0,
			[]Pot{{Amount: 200, EligiblePlayers: []int{0, 1}}}, []Uncalled{{PlayerIdx: 1, Amount: 300}}, [][]int{{0}},
			[]int{200, 300, 0}, [][]Winner{{{PlayerIdx: 0, Amount: 200}}}, 1},
		{"a side pot with one eligible seat is paid to it and listed as its own pot", 0,
			[]Pot{{Amount: 300, EligiblePlayers: []int{0, 1}}, {Amount: 400, EligiblePlayers: []int{1}}}, nil, [][]int{{0}},
			[]int{300, 400, 0}, [][]Winner{{{PlayerIdx: 0, Amount: 300}}, {{PlayerIdx: 1, Amount: 400}}}, 2},
		{"a pot with no eligible seat is skipped", 0,
			[]Pot{{Amount: 0, EligiblePlayers: nil}, {Amount: 30, EligiblePlayers: []int{0, 1}}}, nil, [][]int{{0}},
			[]int{30, 0, 0}, nil, 1},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			gs := newTable(1000, 1000, 1000)
			gs.ButtonIdx = c.button
			gs.Pots, gs.Uncalled = c.pots, c.uncalled
			gs.awardPots(winnersAre(c.winners...), make([]string, 3))
			var paid [][]Winner
			for _, pot := range gs.Pots {
				if len(pot.Winners) > 0 {
					paid = append(paid, pot.Winners)
				}
			}
			for i, p := range gs.Players {
				if got := p.Stack - 1000; got != c.wantGain[i] {
					t.Errorf("seat %d gained %d, want %d", i, got, c.wantGain[i])
				}
			}
			if c.wantPaid != nil && !reflect.DeepEqual(paid, c.wantPaid) {
				t.Errorf("winners %+v, want %+v", paid, c.wantPaid)
			}
			if len(paid) != c.potsPaid {
				t.Errorf("%d pots paid, want %d", len(paid), c.potsPaid)
			}
		})
	}
	t.Run("everyone else folding pays the last player the whole pot without judging any hand", func(t *testing.T) {
		gs := dealtAndPlayed(t, []int{1000, 1000, 1000}, raiseTo(40), callMove, foldMove, streetMove, foldMove)
		play(t, gs, streetMove)
		w := winnersOf(gs)
		if len(w) != 1 || w[0].PlayerIdx != 0 || w[0].Amount != 90 || w[0].HandDesc != "others folded" || !gs.IsHandComplete() {
			t.Fatalf("winners %+v, complete %v", w, gs.IsHandComplete())
		}
		got := []int{gs.Players[0].Winnings, gs.Players[1].Winnings, gs.Players[2].Winnings}
		if want := []int{50, -40, -10}; !reflect.DeepEqual(got, want) || gs.Players[0].Stack != 1050 {
			t.Errorf("winnings %v, want %v; winner's stack %d, want 1050", got, want, gs.Players[0].Stack)
		}
	})
}
