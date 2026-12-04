package stats

import (
	"encoding/json"
	"fmt"
	"math"
	"math/rand"
	"os"
	"testing"
	"time"

	"github.com/rizzwareengineer/no-LLMit/engine/history"
)

func generatedHands(tb testing.TB, n int, seed int64) []history.HandRecord {
	tb.Helper()
	f, err := os.Open("../../dataset/tests/fixtures/generated/hands.jsonl")
	if err != nil {
		tb.Skip(err)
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

func TestABuilderFedHandByHandWithLateEVMatchesOneBuiltAtOnce(t *testing.T) {
	hands := generatedHands(t, 900, 3)
	projected := make([]Hand, len(hands))
	for i, h := range hands {
		projected[i] = Project(h)
	}
	b := NewBuilder(Blinds(projected)...)
	var late []int
	rng := rand.New(rand.NewSource(5))
	for i, h := range projected {
		if h.needsEV && rng.Intn(2) == 0 {
			h.ev = nil
			late = append(late, i)
		}
		b.Add(h)
		if len(late) > 0 && rng.Intn(4) == 0 {
			k := rng.Intn(len(late))
			b.SetEV(late[k], projected[late[k]])
			late = append(late[:k], late[k+1:]...)
		}
		if i%97 == 0 {
			b.Stats()
		}
	}
	for _, i := range late {
		b.SetEV(i, projected[i])
	}
	s1, t1 := ComputeHands(projected)
	got, _ := json.Marshal([]any{b.Stats(), b.Timeline()})
	want, _ := json.Marshal([]any{s1, t1})
	if string(got) != string(want) {
		t.Error("the builder fed hand by hand differs from one built at once")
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
	projected := make([]Hand, len(hands))
	for i, h := range hands {
		projected[i] = Project(h)
		projected[i].needsEV = false
	}
	b := NewBuilder(Blinds(projected)...)
	for _, h := range projected {
		b.Add(h)
	}
	models := 0
	for name, a := range b.accs {
		got, want := b.result(a).BB100CI, twoPassCI(a.bbs, cumMean(a.bbCum))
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
