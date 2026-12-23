package api

import (
	"bytes"
	"encoding/json"
	"math"
	"math/rand"
	"slices"
	"testing"
	"time"

	"github.com/rizzwareengineer/no-LLMit/engine/history"
	"github.com/rizzwareengineer/no-LLMit/engine/stats"
)

func mixedHands(t *testing.T, n int) []history.HandRecord {
	t.Helper()
	hands := scaleHands(t, n)
	rng := rand.New(rand.NewSource(7))
	for i := range hands {
		cfg := defaultTables[rng.Intn(len(defaultTables))]
		hands[i].TableKey = cfg.key()
		hands[i].Config.SmallBlind, hands[i].Config.BigBlind = cfg.SmallBlind, cfg.BigBlind
		if rng.Intn(6) == 0 {
			hands[i].TableKey = ""
		}
		hands[i].StartedAt = hands[i].StartedAt.Add(time.Duration(rng.Intn(4)) * time.Second)
	}
	return hands
}

func sameStats(t *testing.T, c *statsCache) ([]byte, []byte) {
	t.Helper()
	_, s := fullStats(t, c)
	_, l := c.getTimeline()
	s.GeneratedAt, l.GeneratedAt = time.Time{}, time.Time{}
	a, _ := json.Marshal(s)
	b, _ := json.Marshal(l)
	return a, b
}

func rebuilt(c *statsCache) *statsCache {
	c.mu.Lock()
	hands := slices.Clone(c.hands)
	c.mu.Unlock()
	f := newTestCache(nil)
	f.tables, f.seated = c.tables, c.seated
	f.replace(hands)
	f.recompute()
	return f
}

func TestIncrementalStatsEqualAFullRebuildForShuffledArrival(t *testing.T) {
	t.Parallel()
	hands := mixedHands(t, 500)
	later := hands[400:]
	hands = hands[:400]
	rng := rand.New(rand.NewSource(11))
	order := rng.Perm(len(hands))
	for i := range order {
		if rng.Intn(4) > 0 {
			order[i] = i
		}
	}
	seen := map[int]bool{}
	var arrival []int
	for _, i := range order {
		if !seen[i] {
			seen[i] = true
			arrival = append(arrival, i)
		}
	}
	for i := range hands {
		if !seen[i] {
			arrival = append(arrival, i)
		}
	}
	c := newTestCache(nil)
	for _, cfg := range defaultTables {
		c.tables = append(c.tables, &Table{cfg: cfg, seated: []string{"x"}})
	}
	checked := 0
	for k, i := range arrival {
		h := hands[i]
		c.add(h)
		if rng.Intn(5) == 0 || k == len(arrival)-1 {
			c.recompute()
			gotS, gotT := sameStats(t, c)
			wantS, wantT := sameStats(t, rebuilt(c))
			if !bytes.Equal(gotS, wantS) || !bytes.Equal(gotT, wantT) {
				t.Fatalf("after %d hands the incremental stats differ from a full rebuild", k+1)
			}
			checked++
		}
	}
	if checked < 20 {
		t.Fatalf("only %d checks", checked)
	}
	slices.SortStableFunc(later, func(a, b history.HandRecord) int { return a.StartedAt.Compare(b.StartedAt) })
	b := c.builder
	for k, h := range later {
		h.StartedAt = h.StartedAt.Add(time.Hour)
		c.add(h)
		c.recompute()
		gotS, gotT := sameStats(t, c)
		wantS, wantT := sameStats(t, rebuilt(c))
		if !bytes.Equal(gotS, wantS) || !bytes.Equal(gotT, wantT) {
			t.Fatalf("after %d hands in order the incremental stats differ from a full rebuild", k+1)
		}
	}
	if c.builder != b {
		t.Error("hands arriving in order rebuilt the stats from scratch")
	}
	hands = append(hands, later...)
	gotS, _ := sameStats(t, c)
	var s stats.Stats
	json.Unmarshal(gotS, &s)
	if s.Scope.Hands != len(hands) {
		t.Errorf("%d hands, want %d", s.Scope.Hands, len(hands))
	}
}

func TestEachTablesRowsMatchTheStatsOfItsOwnHands(t *testing.T) {
	c := scaleCache(mixedHands(t, 300))
	_, all := fullStats(t, c)
	if len(all.Tables) != len(c.tables) {
		t.Fatalf("%d tables in the stats, want %d", len(all.Tables), len(c.tables))
	}
	for _, tb := range all.Tables {
		var hands []stats.Hand
		for _, h := range c.hands {
			if h := c.tag(h); h.TableKey.Value() == tb.Key {
				hands = append(hands, h)
			}
		}
		own, _ := stats.ComputeHands(hands)
		if tb.Hands != own.Scope.Hands || len(tb.Models) != len(own.Models) {
			t.Fatalf("%s: %d rows over %d hands, want %d over %d", tb.Key, len(tb.Models), tb.Hands, len(own.Models), own.Scope.Hands)
		}
		rows := map[string]stats.TableModel{}
		for _, m := range tb.Models {
			rows[m.Name] = m
		}
		for _, m := range own.Models {
			got, chips := rows[m.Name], float64(m.NetChips*all.Scope.BigBlind)/float64(own.Scope.BigBlind)
			if got.Hands != m.Hands || got.NetChips != int(math.Round(chips)) || got.BB100 != stats.Round(m.BB100, stats.ExactPlaces) {
				t.Errorf("%s %s: %d hands, %d chips, %v bb/100; want %d, %v, %v", tb.Key, m.Name, got.Hands, got.NetChips, got.BB100, m.Hands, chips, m.BB100)
			}
		}
	}
}

func TestNothingIsRecomputedWhenNoHandWasAdded(t *testing.T) {
	hands := mixedHands(t, 50)
	c := scaleCache(hands)
	c.mu.Lock()
	gen := c.gen
	c.mu.Unlock()
	c.recompute()
	c.add(hands[3])
	c.recompute()
	if c.gen != gen {
		t.Errorf("an idle recompute ran %d times", c.gen-gen)
	}
	h := scaleHands(t, 51)[50]
	h.StartedAt = h.StartedAt.Add(time.Hour)
	c.add(h)
	c.recompute()
	if c.gen != gen+1 {
		t.Errorf("a new hand ran %d recomputes, want 1", c.gen-gen)
	}
}
