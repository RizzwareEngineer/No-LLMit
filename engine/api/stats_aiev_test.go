package api

import (
	"encoding/json"
	"fmt"
	"math"
	"net/http"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"

	"github.com/rizzwareengineer/no-LLMit/engine/history"
	"github.com/rizzwareengineer/no-LLMit/engine/stats"
)

func TestAFinishedHandCarriesItsAllInEV(t *testing.T) {
	hands := statsHands(t)
	for i, h := range hands {
		if want := i >= 3; (h.AIEV != nil) != want {
			t.Errorf("hand %d: aiev %v, want stored %v", i+1, h.AIEV, want)
		}
	}
	fresh := make([]history.HandRecord, len(hands))
	for i, h := range hands {
		h.HandID, h.AIEV = fmt.Sprintf("tbl_stats_fresh-%06d", i+1), nil
		fresh[i] = h
	}
	got, _ := json.Marshal(stats.Compute(hands))
	want, _ := json.Marshal(stats.Compute(fresh))
	if string(got) != string(want) {
		t.Errorf("stats from stored all-in EV differ from stats worked out afresh")
	}
}

func writeHands(t *testing.T, dir string, hands []history.HandRecord) {
	t.Helper()
	var b strings.Builder
	for _, h := range hands {
		line, err := json.Marshal(h)
		if err != nil {
			t.Fatal(err)
		}
		b.Write(append(line, '\n'))
	}
	if err := os.WriteFile(filepath.Join(dir, "hands.jsonl"), []byte(b.String()), 0o644); err != nil {
		t.Fatal(err)
	}
}

func TestAHandWithoutAStoredAllInEVCountsAtItsAllInEVInTheNextStats(t *testing.T) {
	stored := statsHands(t)
	want := map[string]stats.Model{}
	for _, m := range stats.Compute(stored).Models {
		want[m.Name] = m
	}
	bare := slices.Clone(stored)
	for i := range bare {
		bare[i].AIEV = nil
	}
	check := func(t *testing.T, c *statsCache) {
		t.Helper()
		_, s := c.get("/api/stats")
		if s.Scope.Hands != len(bare) {
			t.Fatalf("%d hands, want %d", s.Scope.Hands, len(bare))
		}
		adjusted := 0
		for _, m := range s.Models {
			if math.Abs(m.AIEVBB100-want[m.Name].AIEVBB100) > 1e-9 {
				t.Errorf("%s: all-in EV %v bb/100, want %v; its net result is %v", m.Name, m.AIEVBB100, want[m.Name].AIEVBB100, m.BB100)
			}
			if math.Abs(m.AIEVBB100-m.BB100) > 1 {
				adjusted++
			}
		}
		if adjusted == 0 {
			t.Error("no model's all-in EV differs from its net result; the hands prove nothing")
		}
	}
	t.Run("loaded", func(t *testing.T) {
		dir := t.TempDir()
		t.Setenv("HAND_LOG_DIR", dir)
		t.Setenv("SUPABASE_URL", "")
		writeHands(t, dir, bare)
		c := newStatsCache()
		go c.run()
		waitFor(t, "the load", func() bool { code, _ := c.get("/api/stats"); return code == http.StatusOK })
		check(t, c)
	})
	t.Run("added", func(t *testing.T) {
		c := newTestCache(nil)
		for _, h := range bare {
			c.add(h)
			c.recompute()
		}
		check(t, c)
	})
}
