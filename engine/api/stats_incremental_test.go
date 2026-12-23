package api

import (
	"bytes"
	"encoding/json"
	"math"
	"math/rand"
	"runtime"
	"slices"
	"sync"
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
	f.tableKeys, f.seated = c.tableKeys, c.seated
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
	c.tableKeys = keys(defaultTables)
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
	if len(all.Tables) != len(c.tableKeys) {
		t.Fatalf("%d tables in the stats, want %d", len(all.Tables), len(c.tableKeys))
	}
	for _, tb := range all.Tables {
		var hands []stats.Hand
		for _, h := range c.hands {
			if h.TableKey.Value() == tb.Key {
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

func requireOneState(t *testing.T, c *statsCache, when string, hands int) {
	t.Helper()
	_, s := fullStats(t, c)
	_, tl := c.getTimeline()
	if s.Scope.Hands != hands || tl.Hands != hands || !tl.GeneratedAt.Equal(s.GeneratedAt) {
		t.Fatalf("%s: statistics of %d hands made at %v, timeline of %d made at %v; want both of %d from one moment", when, s.Scope.Hands, s.GeneratedAt, tl.Hands, tl.GeneratedAt, hands)
	}
}

func TestALateHandChangesNothingUntilTheNextCalculationWhichPutsItInItsPlace(t *testing.T) {
	hands := mixedHands(t, 61)
	slices.SortStableFunc(hands, func(a, b history.HandRecord) int { return a.StartedAt.Compare(b.StartedAt) })
	const late = 30
	for _, c := range []struct {
		name string
		at   time.Time
	}{
		{"before every other hand", hands[0].StartedAt.Add(-time.Hour)},
		{"in the middle", hands[late].StartedAt},
		{"at the moment of the last hand", hands[60].StartedAt},
	} {
		t.Run(c.name, func(t *testing.T) {
			cache := scaleCache(slices.Delete(slices.Clone(hands), late, late+1))
			sentS, sentT := sameStats(t, cache)
			tag := serveTimeline(cache, nil).Header().Get("ETag")
			h := hands[late]
			h.StartedAt = c.at
			for range 2 {
				cache.add(h)
				if s, tl := sameStats(t, cache); !bytes.Equal(s, sentS) || !bytes.Equal(tl, sentT) || serveTimeline(cache, nil).Header().Get("ETag") != tag {
					t.Error("the hand changed what was sent before the next calculation")
				}
				requireOneState(t, cache, "before the calculation", 60)
			}
			for range 2 {
				cache.recompute()
				requireOneState(t, cache, "after the calculation", 61)
				cache.add(h)
			}
			gotS, gotT := sameStats(t, cache)
			wantS, wantT := sameStats(t, rebuilt(cache))
			if !bytes.Equal(gotS, wantS) || !bytes.Equal(gotT, wantT) {
				t.Error("the statistics with the late hand differ from a full rebuild")
			}
			if !slices.IsSortedFunc(cache.hands, func(a, b stats.Hand) int { return a.StartedAt.Compare(b.StartedAt) }) {
				t.Error("the hands are out of order")
			}
		})
	}
}

func TestATimelineAskedForAfterALateHandIsStillTheOneOfTheStatisticsSent(t *testing.T) {
	hands := mixedHands(t, 61)
	c := scaleCache(hands[1:])
	c.add(hands[0])
	requireOneState(t, c, "with a late hand waiting", 60)
	c.recompute()
	requireOneState(t, c, "with the late hand counted", 61)
}

func TestHandsThatComeInDuringTheCalculationsLeaveStatisticsAndTimelineTogether(t *testing.T) {
	hands := mixedHands(t, 120)
	c := scaleCache(hands[30:60])
	_, first := fullStats(t, c)
	sent := map[time.Time]int{first.GeneratedAt: 30}
	arrivals := append(slices.Clone(hands), hands[:60]...)
	rand.New(rand.NewSource(5)).Shuffle(len(arrivals), func(i, j int) { arrivals[i], arrivals[j] = arrivals[j], arrivals[i] })
	var arriving, reading sync.WaitGroup
	for part := range slices.Chunk(arrivals, 60) {
		arriving.Go(func() {
			for _, h := range part {
				c.add(h)
				runtime.Gosched()
			}
		})
	}
	arrived := make(chan struct{})
	go func() { arriving.Wait(); close(arrived) }()
	type answer struct {
		at    time.Time
		hands int
		tag   string
	}
	answers := make([][]answer, 2)
	stop := make(chan struct{})
	for r := range answers {
		reading.Go(func() {
			for {
				w := serveTimeline(c, nil)
				var tl stats.Timeline
				if err := json.Unmarshal(w.Body.Bytes(), &tl); err != nil {
					t.Error(err)
					return
				}
				answers[r] = append(answers[r], answer{tl.GeneratedAt, tl.Hands, w.Header().Get("ETag")})
				select {
				case <-stop:
					return
				default:
				}
			}
		})
	}
	for done := false; !done; {
		select {
		case <-arrived:
			done = true
		default:
		}
		c.recompute()
		_, s := fullStats(t, c)
		sent[s.GeneratedAt] = s.Scope.Hands
	}
	close(stop)
	reading.Wait()
	tagOf := map[time.Time]string{}
	for _, a := range slices.Concat(answers...) {
		if n, ok := sent[a.at]; !ok || n != a.hands {
			t.Errorf("a timeline of %d hands made at %v, when statistics of %d were made", a.hands, a.at, n)
		}
		if was, ok := tagOf[a.at]; ok && was != a.tag {
			t.Errorf("the timeline made at %v had the tags %s and %s", a.at, was, a.tag)
		}
		tagOf[a.at] = a.tag
	}
	requireOneState(t, c, "after the last hand", len(hands))
	gotS, gotT := sameStats(t, c)
	wantS, wantT := sameStats(t, rebuilt(c))
	if !bytes.Equal(gotS, wantS) || !bytes.Equal(gotT, wantT) {
		t.Error("the statistics differ from a full rebuild")
	}
}
