package stats

import (
	"reflect"
	"slices"
	"testing"

	"github.com/rizzwareengineer/no-LLMit/engine/history"
)

func ones(n int) []float64 {
	out := make([]float64, n)
	for i := range out {
		out[i] = 1
	}
	return out
}

func TestCurveThinsToEveryStepthHandPastTheCap(t *testing.T) {
	t.Run("199 hands keep every hand, 200 points with the origin", func(t *testing.T) {
		c := curve(ones(199))
		if len(c) != 200 || c[1] != [2]float64{1, 1} || c[199] != [2]float64{199, 199} {
			t.Errorf("%d points, second %v, last %v", len(c), c[1], c[len(c)-1])
		}
	})
	t.Run("391 hands keep every second hand and the last, 197 points", func(t *testing.T) {
		c := curve(ones(391))
		if len(c) != 197 || c[1] != [2]float64{2, 2} || c[195] != [2]float64{390, 390} || c[196] != [2]float64{391, 391} {
			t.Errorf("%d points, second %v, last two %v %v", len(c), c[1], c[len(c)-2], c[len(c)-1])
		}
	})
	t.Run("400 hands keep every third hand and the last, 135 points", func(t *testing.T) {
		c := curve(ones(400))
		if len(c) != 135 || c[1] != [2]float64{3, 3} || c[133] != [2]float64{399, 399} || c[134] != [2]float64{400, 400} {
			t.Errorf("%d points, second %v, last two %v %v", len(c), c[1], c[len(c)-2], c[len(c)-1])
		}
	})
}

func cycled(hands []history.HandRecord, n int) []history.HandRecord {
	out := make([]history.HandRecord, n)
	for i := range out {
		out[i] = hands[i%len(hands)]
	}
	return out
}

func TestMatchupBucketIsOneHandUpTo1200Hands(t *testing.T) {
	hands := fixtureHands(t)
	t.Run("1200 hands sum one hand per matchups change point", func(t *testing.T) {
		if _, tl := ComputeWithTimeline(cycled(hands, 1200)); tl.MatchupBucket != 1 || tl.ProfileStep != 25 {
			t.Errorf("bucket %d step %d, want 1 and 25", tl.MatchupBucket, tl.ProfileStep)
		}
	})
	t.Run("1201 hands sum two hands per change point", func(t *testing.T) {
		if _, tl := ComputeWithTimeline(cycled(hands, 1201)); tl.MatchupBucket != 2 || tl.ProfileStep != 25 {
			t.Errorf("bucket %d step %d, want 2 and 25", tl.MatchupBucket, tl.ProfileStep)
		}
	})
}

func allInCopy(t *testing.T, id string) history.HandRecord {
	t.Helper()
	h := fixtureHands(t)[4]
	h.HandID = id
	h.Result.Showdown = slices.Clone(h.Result.Showdown)
	aievCache.Delete(id)
	t.Cleanup(func() { aievCache.Delete(id) })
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
	t.Run("an all-in whose showdown lacks a player's hole cards keeps the actual result", func(t *testing.T) {
		h := allInCopy(t, "fixture-allin-no-cards")
		h.Result.Showdown[1].HoleCards = nil
		got := computeAIEV(h)
		if !reflect.DeepEqual(got, map[int]float64{0: -1000, 1: 1010, 2: -10}) {
			t.Errorf("aiev %v, want the actual nets", got)
		}
	})
}
