package stats

import (
	"reflect"
	"slices"
	"testing"
)

func TestAnAllInWhoseShowdownLacksHoleCardsKeepsTheActualResult(t *testing.T) {
	h := fixtureHands(t)[4]
	h.Result.Showdown = slices.Clone(h.Result.Showdown)
	h.Result.Showdown[1].HoleCards = nil
	got := workAIEV(h)
	if !reflect.DeepEqual(got, map[int]float64{0: -1000, 1: 1010, 2: -10}) {
		t.Errorf("aiev %v, want the actual nets", got)
	}
}
