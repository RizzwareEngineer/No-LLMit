package stats

import (
	"testing"

	"github.com/rizzwareengineer/no-LLMit/engine/history"
)

func TestAStoredAllInEVIsUsedAsItIs(t *testing.T) {
	for _, i := range []int{0, 4} {
		h := fixtureHands(t)[i]
		h.AIEV = map[int]float64{0: 40, 1: -60, 2: 20}
		seat := map[string]int{}
		for _, s := range h.Seats {
			seat[s.Name] = s.Seat
		}
		for _, x := range Compute([]history.HandRecord{h}).Models {
			wantFloat(t, x.Name, x.AIEVBB100, 100*h.AIEV[seat[x.Name]]/float64(h.Config.BigBlind))
		}
	}
}
