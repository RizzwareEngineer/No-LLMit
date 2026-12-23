package api

import (
	"fmt"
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
		for i := range scaleBase {
			scaleBase[i].AIEV = stats.AIEV(scaleBase[i])
		}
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

func scaleCache(hands []history.HandRecord) *statsCache {
	c := newTestCache(nil)
	c.hub = newHub()
	c.seated = []string{"a"}
	for _, cfg := range defaultTables {
		c.tables = append(c.tables, &Table{cfg: cfg, seated: []string{"a"}})
	}
	c.replace(projectAll(hands))
	c.recompute()
	return c
}
