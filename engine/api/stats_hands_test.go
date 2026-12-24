package api

import (
	"fmt"
	"math/rand"
	"sync"
	"testing"
	"time"

	"github.com/rizzwareengineer/no-LLMit/engine/history"
	"github.com/rizzwareengineer/no-LLMit/engine/stats"
)

var (
	scaleOnce sync.Once
	scaleBase []history.HandRecord
)

func scaleHands(t *testing.T, n int) []history.HandRecord {
	t.Helper()
	scaleOnce.Do(func() {
		scaleBase = playRandomHands(t, 9, 13)
	})
	start := time.Date(2026, 1, 1, 0, 0, 0, 0, time.UTC)
	out := make([]history.HandRecord, n)
	for i := range out {
		h := scaleBase[i%len(scaleBase)]
		cfg := defaultTables[i%len(defaultTables)]
		h.HandID = fmt.Sprintf("scale-%07d", i)
		h.TableID = fmt.Sprintf("tbl_%d", i/500)
		h.TableKey = cfg.key()
		h.Config.SmallBlind, h.Config.BigBlind = cfg.SmallBlind, cfg.BigBlind
		h.StartedAt = start.Add(time.Duration(i) * time.Second)
		h.EndedAt = h.StartedAt.Add(time.Second)
		out[i] = h
	}
	return out
}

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

func projectAll(hands []history.HandRecord) []stats.Hand {
	out := make([]stats.Hand, len(hands))
	for i, h := range hands {
		out[i] = stats.Project(h)
	}
	return out
}

func statsOf(hands []stats.Hand) stats.Stats {
	b := stats.NewBuilder()
	for _, h := range hands {
		b.Add(h)
	}
	return b.Stats()
}

func scaleCache(hands []history.HandRecord) *statsCache {
	c := newTestCache(nil)
	c.seated = []string{"a"}
	c.tableKeys = keys(defaultTables)
	c.replace(projectAll(hands))
	c.recompute()
	return c
}
