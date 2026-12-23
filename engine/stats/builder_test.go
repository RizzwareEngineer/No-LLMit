package stats

import (
	"encoding/json"
	"fmt"
	"math"
	"math/rand"
	"os"
	"reflect"
	"testing"
	"time"

	"github.com/rizzwareengineer/no-LLMit/engine/history"
)

func generatedHands(tb testing.TB, n int, seed int64) []history.HandRecord {
	tb.Helper()
	f, err := os.Open("../../dataset/tests/fixtures/mock/hands.jsonl")
	if err != nil {
		tb.Fatal(err)
	}
	base, err := history.ReadHands(f)
	f.Close()
	if err != nil || len(base) == 0 {
		tb.Fatalf("%d hands, %v", len(base), err)
	}
	rng := rand.New(rand.NewSource(seed))
	blinds := []int{2, 10, 50, 200}
	start := time.Date(2026, 1, 1, 0, 0, 0, 0, time.UTC)
	out := make([]history.HandRecord, n)
	for i := range out {
		h := base[rng.Intn(len(base))]
		bb := blinds[rng.Intn(len(blinds))]
		h.HandID = fmt.Sprintf("gen%d-%d", seed, i)
		h.TableID = fmt.Sprintf("s%d", i/300)
		h.Config.SmallBlind, h.Config.BigBlind = bb/2, bb
		h.TableKey = fmt.Sprintf("t%d", bb)
		if rng.Intn(5) == 0 {
			h.TableKey = ""
		}
		h.StartedAt = start.Add(time.Duration(i) * time.Second)
		out[i] = h
	}
	return out
}

func compute(hands []history.HandRecord) Stats {
	s, _ := computeWithTimeline(hands)
	return s
}

func computeWithTimeline(hands []history.HandRecord) (Stats, Timeline) {
	b := NewBuilder()
	for _, h := range hands {
		b.Add(Project(h))
	}
	return b.Stats(), b.Timeline()
}

func TestABuilderFedHandByHandMatchesOneBuiltAtOnce(t *testing.T) {
	hands := generatedHands(t, 900, 3)
	b := NewBuilder()
	for i, h := range hands {
		b.Add(Project(h))
		if i%97 == 0 {
			b.Stats()
		}
	}
	s1, t1 := computeWithTimeline(hands)
	got, _ := json.Marshal([]any{b.Stats(), b.Timeline()})
	want, _ := json.Marshal([]any{s1, t1})
	if string(got) != string(want) {
		t.Error("the builder fed hand by hand differs from one built at once")
	}
}

func TestChipsFollowTheMostPlayedBlindAsHandsArrive(t *testing.T) {
	hands := fixtureHands(t)
	b := NewBuilder()
	for _, c := range []struct {
		hand             history.HandRecord
		blind, net, lost int
		matchups         [][4]int
	}{
		{hands[0], 10, 35, 0, [][4]int{{1, 0, 2, 30}}},
		{hands[2], 20, 150, 0, [][4]int{{1, 0, 2, 60}, {2, 0, 1, 60}}},
		{hands[1], 10, 65, 0, [][4]int{{1, 0, 2, 30}, {2, 0, 1, 30}, {3, 1, 2, 390}}},
		{hands[4], 20, -870, 2010, [][4]int{{1, 0, 2, 60}, {2, 0, 1, 60}, {3, 1, 2, 780}, {4, 0, 1, -1000}}},
	} {
		b.Add(Project(c.hand))
		s := b.Stats()
		m := modelsByName(s)[claude]
		if s.Scope.BigBlind != c.blind || m.NetChips != c.net || m.BiggestPotLost != c.lost {
			t.Errorf("after %d hands: blind %d, Claude nets %d and lost at most %d, want %d, %d and %d", b.n, s.Scope.BigBlind, m.NetChips, m.BiggestPotLost, c.blind, c.net, c.lost)
		}
		if got := b.Timeline().Matchups.Rows; !reflect.DeepEqual(got, c.matchups) {
			t.Errorf("after %d hands: matchups %v, want %v", b.n, got, c.matchups)
		}
	}
}

func TestABigBlindOfZeroOrLessCountsAsOne(t *testing.T) {
	for _, bb := range []int{0, -10} {
		h := fixtureHands(t)[0]
		h.Config.BigBlind = bb
		s := compute([]history.HandRecord{h})
		if m := modelsByName(s)[claude]; s.Scope.BigBlind != 1 || m.NetChips != 35 || m.BB100 != 3500 {
			t.Errorf("big blind %d: counted at %d, Claude nets %d chips and %v bb/100, want 1, 35 and 3500", bb, s.Scope.BigBlind, m.NetChips, m.BB100)
		}
	}
}

func twoPassCI(bbs []float64, m float64) *[2]float64 {
	n := float64(len(bbs))
	if n < 2 {
		return nil
	}
	ss := 0.0
	for _, x := range bbs {
		d := x - m
		ss += float64(d * d)
	}
	half := 1.96 * math.Sqrt(ss/(n-1)) / math.Sqrt(n)
	return &[2]float64{100 * (m - half), 100 * (m + half)}
}

func TestTheRunningCIAgreesWithTheTwoPassCIToSixSignificantDigits(t *testing.T) {
	hands := generatedHands(t, 50000, 5)
	b := NewBuilder()
	bbs := map[string][]float64{}
	for _, record := range hands {
		h := Project(record)
		b.Add(h)
		for _, s := range h.seats {
			name := s.name.Value()
			bbs[name] = append(bbs[name], float64(s.net)/float64(h.blind))
		}
	}
	models := 0
	for name, a := range b.accs {
		got, want := b.result(name, a).BB100CI, twoPassCI(bbs[name], cumMean(a.bbCum))
		if (got == nil) != (want == nil) {
			t.Fatalf("%s: running %v, two-pass %v", name, got, want)
		}
		if got == nil {
			continue
		}
		models++
		for i := range got {
			if rel := math.Abs(got[i]-want[i]) / math.Abs(want[i]); !(rel <= 1e-6) {
				t.Errorf("%s bound %d: running %v, two-pass %v (relative difference %.3g)", name, i, got[i], want[i], rel)
			}
		}
	}
	if models == 0 {
		t.Fatal("no model had an interval")
	}
}
