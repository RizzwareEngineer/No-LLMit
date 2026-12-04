package stats

import (
	"reflect"
	"slices"
	"testing"

	"github.com/rizzwareengineer/no-LLMit/engine/history"
)

func allInCopy(t *testing.T, id string) history.HandRecord {
	t.Helper()
	h := fixtureHands(t)[4]
	h.HandID = id
	h.Result.Showdown = slices.Clone(h.Result.Showdown)
	h.AIEV = nil
	return h
}

func TestWarmAIEVWorksOutEveryAllInNotYetCached(t *testing.T) {
	cached := fixtureHands(t)[4]
	t.Run("an all-in already worked out is skipped and the next one is still worked out", func(t *testing.T) {
		fresh := allInCopy(t, "fixture-allin-fresh")
		warmed, left := WarmAIEV([]history.HandRecord{cached, fresh}, -1)
		if !reflect.DeepEqual(warmed, []int{1}) || left != 0 {
			t.Errorf("warmed %v left %d, want [1] and 0", warmed, left)
		}
	})
	t.Run("past the limit every all-in left is counted as remaining", func(t *testing.T) {
		a, b := allInCopy(t, "fixture-allin-a"), allInCopy(t, "fixture-allin-b")
		warmed, left := WarmAIEV([]history.HandRecord{a, b}, 0)
		if len(warmed) != 0 || left != 2 {
			t.Errorf("warmed %v left %d, want none and 2", warmed, left)
		}
	})
	t.Run("the stats are partial until every all-in is worked out", func(t *testing.T) {
		hands := []history.HandRecord{allInCopy(t, "fixture-allin-partial")}
		before := Compute(hands)
		WarmAIEV(hands, -1)
		if after := Compute(hands); !before.Partial || after.Partial {
			t.Errorf("partial %v before warming and %v after, want true then false", before.Partial, after.Partial)
		}
	})
	t.Run("an all-in whose showdown lacks a player's hole cards keeps the actual result", func(t *testing.T) {
		h := allInCopy(t, "fixture-allin-no-cards")
		h.Result.Showdown[1].HoleCards = nil
		got := workAIEV(h)
		if !reflect.DeepEqual(got, map[int]float64{0: -1000, 1: 1010, 2: -10}) {
			t.Errorf("aiev %v, want the actual nets", got)
		}
	})
}
