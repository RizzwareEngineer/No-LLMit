package api

import (
	"bytes"
	"encoding/json"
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
		if rng.Intn(3) == 0 {
			hands[i].AIEV = nil
		}
		hands[i].StartedAt = hands[i].StartedAt.Add(time.Duration(rng.Intn(4)) * time.Second)
	}
	return hands
}

func sameStats(c *statsCache) ([]byte, []byte) {
	c.mu.Lock()
	all := c.all.json
	c.mu.Unlock()
	tl := c.timelineNow().json
	var s stats.Stats
	var l stats.Timeline
	json.Unmarshal(all, &s)
	json.Unmarshal(tl, &l)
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

func TestIncrementalStatsEqualAFullRebuildForShuffledArrivalAndLateEV(t *testing.T) {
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
	var cold []history.HandRecord
	checked := 0
	for k, i := range arrival {
		h := hands[i]
		if stats.Project(h).NeedsEV() {
			cold = append(cold, h)
		}
		c.add(h)
		if len(cold) > 0 && rng.Intn(3) == 0 {
			x := cold[rng.Intn(len(cold))]
			c.mu.Lock()
			c.setAIEV(x, stats.AIEV(x))
			c.mu.Unlock()
		}
		if rng.Intn(5) == 0 || k == len(arrival)-1 {
			c.recompute()
			gotS, gotT := sameStats(c)
			f := rebuilt(c)
			wantS, wantT := sameStats(f)
			if !bytes.Equal(gotS, wantS) || !bytes.Equal(gotT, wantT) {
				t.Fatalf("after %d hands the incremental stats differ from a full rebuild", k+1)
			}
			for key, p := range f.pnl {
				if !bytes.Equal(c.pnl[key], p) {
					t.Fatalf("after %d hands table %s profit and loss %s, rebuilt %s", k+1, key, c.pnl[key], p)
				}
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
		if stats.Project(h).NeedsEV() {
			cold = append(cold, h)
		}
		c.add(h)
		if len(cold) > 0 && rng.Intn(2) == 0 {
			x := cold[rng.Intn(len(cold))]
			c.mu.Lock()
			c.setAIEV(x, stats.AIEV(x))
			c.mu.Unlock()
		}
		c.recompute()
		gotS, gotT := sameStats(c)
		wantS, wantT := sameStats(rebuilt(c))
		if !bytes.Equal(gotS, wantS) || !bytes.Equal(gotT, wantT) {
			t.Fatalf("after %d hands in order the incremental stats differ from a full rebuild", k+1)
		}
	}
	if c.builder != b {
		t.Error("hands arriving in order rebuilt the stats from scratch")
	}
	hands = append(hands, later...)
	for _, x := range cold {
		c.mu.Lock()
		c.setAIEV(x, stats.AIEV(x))
		c.mu.Unlock()
	}
	c.recompute()
	gotS, gotT := sameStats(c)
	wantS, wantT := sameStats(rebuilt(c))
	if !bytes.Equal(gotS, wantS) || !bytes.Equal(gotT, wantT) {
		t.Fatal("once every all-in EV arrived the incremental stats differ from a full rebuild")
	}
	var s stats.Stats
	json.Unmarshal(gotS, &s)
	if s.Partial || s.Scope.Hands != len(hands) {
		t.Errorf("partial %v, %d hands", s.Partial, s.Scope.Hands)
	}
}

func TestEachTablesProfitAndLossMatchesItsOwnStats(t *testing.T) {
	c := scaleCache(mixedHands(t, 300))
	for _, tb := range c.tables {
		key := tb.cfg.key()
		var hands []stats.Hand
		for _, h := range c.hands {
			if h := c.tag(h.Hand); h.TableKey == key {
				hands = append(hands, h)
			}
		}
		s, _ := stats.ComputeHands(hands)
		rows := make([]stats.TableModel, len(s.Models))
		for i, m := range s.Models {
			rows[i] = stats.TableModel{Name: m.Name, Hands: m.Hands, NetChips: m.NetChips, BB100: m.BB100}
		}
		if want := tablePnL(s.Scope.Hands, rows); !bytes.Equal(c.pnl[key], want) {
			t.Errorf("%s: %s, want %s", key, c.pnl[key], want)
		}
	}
}

func TestNothingIsRecomputedWhenNoHandOrAllInEVChanged(t *testing.T) {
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
