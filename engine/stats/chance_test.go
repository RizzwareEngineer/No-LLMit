package stats

import (
	"reflect"
	"testing"

	"github.com/rizzwareengineer/no-LLMit/engine/game"
)

func sum(xs []int) int {
	n := 0
	for _, x := range xs {
		n += x
	}
	return n
}

func TestWinChancesAcesOverKingsBeforeTheFlop(t *testing.T) {
	got := WinChances([][]game.Card{cards(t, "Ah", "Ad"), cards(t, "Kc", "Ks")}, nil)
	if sum(got) != 100 || got[0] < 80 || got[0] > 84 {
		t.Errorf("AA against KK = %v, want about 82 to 18 summing to 100", got)
	}
}

func TestWinChancesCountEveryRiverOnTheTurn(t *testing.T) {
	got := WinChances([][]game.Card{cards(t, "Ah", "2h"), cards(t, "Tc", "Js")}, cards(t, "9h", "8h", "7c", "3d"))
	if want := []int{20, 80}; !reflect.DeepEqual(got, want) {
		t.Errorf("flush draw against a made straight on the turn = %v, want %v (9 of 44 rivers)", got, want)
	}
}

func TestWinChancesCountEveryTurnAndRiverOnTheFlop(t *testing.T) {
	got := WinChances([][]game.Card{cards(t, "Ah", "2h"), cards(t, "Tc", "Js")}, cards(t, "9h", "8h", "7c"))
	if want := []int{37, 63}; !reflect.DeepEqual(got, want) {
		t.Errorf("flush draw against a made straight on the flop = %v, want %v (362 of 990 boards)", got, want)
	}
}

func TestWinChancesSplitATie(t *testing.T) {
	got := WinChances([][]game.Card{cards(t, "Ah", "Kd"), cards(t, "As", "Kc")}, cards(t, "Qh", "Jd", "Tc", "2s", "3h"))
	if want := []int{50, 50}; !reflect.DeepEqual(got, want) {
		t.Errorf("the same straight = %v, want %v", got, want)
	}
}

func TestWinChancesOnTheRiverAreAllOrNothing(t *testing.T) {
	got := WinChances([][]game.Card{cards(t, "As", "Ah"), cards(t, "Ks", "Kh")}, cards(t, "Ac", "7d", "2c", "9s", "4h"))
	if want := []int{100, 0}; !reflect.DeepEqual(got, want) {
		t.Errorf("a set of aces against kings on the river = %v, want %v", got, want)
	}
}

func TestWinChancesThreeWaySumTo100AndRepeat(t *testing.T) {
	holes := [][]game.Card{cards(t, "Ah", "Ad"), cards(t, "Kc", "Ks"), cards(t, "7h", "8h")}
	a, b := WinChances(holes, cards(t, "2c", "9d", "Th")), WinChances(holes, cards(t, "2c", "9d", "Th"))
	if sum(a) != 100 || !reflect.DeepEqual(a, b) || !(a[0] > a[2] && a[2] > a[1]) {
		t.Errorf("three ways on the flop = %v then %v", a, b)
	}
}

func TestAWinChanceWorkedOutStaysCachedAfterTheNextOne(t *testing.T) {
	queens := [][]game.Card{cards(t, "Ah", "Kh"), cards(t, "Qs", "Qd")}
	queensBoard := cards(t, "2c", "7d", "9h", "Js", "3s")
	aces := [][]game.Card{cards(t, "Ac", "Ad"), cards(t, "Kc", "Kd")}
	acesBoard := cards(t, "2h", "7c", "9d", "Jh", "3d")
	WinChances(queens, queensBoard)
	WinChances(aces, acesBoard)
	if got := CachedWinChances(queens, queensBoard); !reflect.DeepEqual(got, []int{0, 100}) {
		t.Errorf("cached queens over ace-king %v, want [0 100]", got)
	}
	if got := CachedWinChances(aces, acesBoard); !reflect.DeepEqual(got, []int{100, 0}) {
		t.Errorf("cached aces over kings %v, want [100 0]", got)
	}
}

func TestPercentsSumTo100AndKeepALiveDrawAboveZero(t *testing.T) {
	cases := []struct {
		in   []float64
		want []int
	}{
		{[]float64{1, 1, 1}, []int{34, 33, 33}},
		{[]float64{0.995, 0.005, 0}, []int{99, 1, 0}},
		{[]float64{0.999, 0.001}, []int{99, 1}},
		{[]float64{0.5, 0.5}, []int{50, 50}},
		{[]float64{0, 0}, []int{0, 0}},
		{[]float64{0.8187, 0.1813}, []int{82, 18}},
		{[]float64{1, 1, 1, 1, 1, 1}, []int{17, 17, 17, 17, 16, 16}},
	}
	for _, c := range cases {
		if got := Percents(c.in); !reflect.DeepEqual(got, c.want) {
			t.Errorf("Percents(%v) = %v, want %v", c.in, got, c.want)
		}
	}
}
