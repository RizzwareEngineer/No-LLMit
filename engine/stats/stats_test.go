package stats

import (
	"math"
	"reflect"
	"testing"

	"github.com/rizzwareengineer/no-LLMit/engine/game"
	"github.com/rizzwareengineer/no-LLMit/engine/history"
)

func cards(t *testing.T, ss ...string) []game.Card {
	t.Helper()
	cs, err := parseCards(ss)
	if err != nil {
		t.Fatal(err)
	}
	return cs
}

func near(a, b float64) bool { return math.Abs(a-b) < 1e-9 }

func TestCurveDownsampling(t *testing.T) {
	short := curveOf([]float64{1, -1, -0.5})
	if len(short) != 4 || short[0] != [2]float64{0, 0} || short[3] != [2]float64{3, -0.5} {
		t.Errorf("short curve: %v", short)
	}
	for n, points := range map[int]int{199: 200, 200: 101, 391: 197, 396: 199, 397: 134, 1000: 168, 1001: 168, 12345: 197} {
		cum := make([]float64, n)
		for i := range cum {
			cum[i] = float64(i + 1)
		}
		c := curveOf(cum)
		if len(c) != points || c[0] != [2]float64{0, 0} || c[len(c)-1] != [2]float64{float64(n), float64(n)} {
			t.Errorf("n=%d: %d points, want %d: every hand up to 199, past that the fewest hands per point that keep 200 points or less; first %v, last %v", n, len(c), points, c[0], c[len(c)-1])
		}
		for i := 1; i < len(c); i++ {
			if c[i][0] <= c[i-1][0] || c[i][1] != c[i][0] {
				t.Fatalf("n=%d: point %d is %v after %v", n, i, c[i], c[i-1])
			}
		}
	}
}

func TestPreflopAllInEquityIsTheSameOnEveryRun(t *testing.T) {
	holes := [][]game.Card{cards(t, "As", "Ah"), cards(t, "Ks", "Kh")}
	pots := []game.Pot{{Amount: 1, EligiblePlayers: []int{0, 1}}}
	if a, b := expectedWinnings(holes, nil, pots), expectedWinnings(holes, nil, pots); !reflect.DeepEqual(a, b) {
		t.Errorf("preflop equity %v then %v", a, b)
	}
}

func TestAIEVWithSidePotTheRecordOmits(t *testing.T) {
	act := func(street string, seat int, kind string, amount int) history.ActionRecord {
		return history.ActionRecord{Street: street, Seat: seat, Status: "ok", Applied: history.AppliedAction{Type: kind, Amount: amount}}
	}
	h := history.HandRecord{
		HandID: "side-pot", Config: history.HandConfig{BigBlind: 10},
		Seats:  []history.SeatRecord{{Seat: 0}, {Seat: 1}, {Seat: 2}},
		Blinds: []history.BlindRecord{{Seat: 1, Amount: 5}, {Seat: 2, Amount: 10}},
		Board:  []string{"9h", "8h", "7c", "3h", "4s"},
		Actions: []history.ActionRecord{
			act("preflop", 0, "ALL_IN", 100), act("preflop", 1, "RAISE", 300), act("preflop", 2, "CALL", 290),
			act("flop", 1, "BET", 200), act("flop", 2, "FOLD", 0),
		},
		Result: history.HandResult{
			Pots:     []history.PotRecord{{Amount: 300, EligibleSeats: []int{0, 1}, WinnerSeats: []int{0}}},
			Showdown: []history.ShowdownRecord{{Seat: 0, HoleCards: []string{"Ah", "2h"}}, {Seat: 1, HoleCards: []string{"Tc", "Js"}}},
			Net:      map[int]int{0: 200, 1: 100, 2: -300},
		},
	}
	got := AIEV(h)
	want := map[int]float64{0: 362.0/990*300 - 100, 1: 628.0/990*300 + 100, 2: -300}
	for seat, w := range want {
		if !near(got[seat], w) {
			t.Errorf("seat %d aiev %v, want %v", seat, got[seat], w)
		}
	}
}

func TestMissRateCountsOnlyTheModelsOwnMisses(t *testing.T) {
	var acts []history.ActionRecord
	for _, d := range []struct {
		status  string
		retried bool
	}{{"ok", false}, {"ok", true}, {"illegal", true}, {"unparseable", true}, {"timeout", false}, {"timeout", true}, {"api_error", false}, {"service_error", false}} {
		acts = append(acts, history.ActionRecord{Street: "flop", Seat: 0, Status: d.status, Retried: d.retried, Applied: history.AppliedAction{Type: "CHECK"}})
	}
	acts = append(acts, history.ActionRecord{Street: "flop", Seat: 1, Status: "ok", Applied: history.AppliedAction{Type: "CHECK"}})
	h := history.HandRecord{
		HandID: "misses", TableID: "t", Config: history.HandConfig{BigBlind: 10},
		Seats:   []history.SeatRecord{{Seat: 0, Name: "A"}, {Seat: 1, Name: "B"}, {Seat: 2, Name: "C"}},
		Actions: acts,
		Result:  history.HandResult{Net: map[int]int{0: 0, 1: 0, 2: 0}},
	}
	m := map[string]Model{}
	for _, x := range compute([]history.HandRecord{h}).Models {
		m[x.Name] = x
	}
	if r := m["A"].MissRate; r == nil || *r != 0.25 {
		t.Errorf("A miss_rate = %v, want 2/8", r)
	}
	if r := m["B"].MissRate; r == nil || *r != 0 {
		t.Errorf("B miss_rate = %v, want 0", r)
	}
	if m["C"].MissRate != nil {
		t.Errorf("C made no decision: miss_rate %v, want null", *m["C"].MissRate)
	}
}
