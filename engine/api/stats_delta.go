package api

import (
	"bytes"
	"encoding/json"
	"log"

	"github.com/rizzwareengineer/no-LLMit/engine/stats"
)

type statsChange struct {
	stats.Stats
	Models     []stats.Model     `json:"models,omitempty"`
	Tables     []stats.Table     `json:"tables,omitempty"`
	ModelNames []string          `json:"model_names"`
	Changed    []json.RawMessage `json:"changed"`
}

type rowChange struct {
	stats.Model
	BBFrom   *int `json:"cumulative_bb_from,omitempty"`
	AIEVFrom *int `json:"cumulative_aiev_bb_from,omitempty"`
}

type sentRow struct {
	json     []byte
	bb, aiev [][2]float64
}

func (c *statsCache) changedRows(s stats.Stats) statsChange {
	ev := statsChange{Stats: s, ModelNames: []string{}, Changed: []json.RawMessage{}}
	rows := make(map[string]sentRow, len(s.Models))
	for _, m := range s.Models {
		b, err := json.Marshal(m)
		if err != nil {
			log.Printf("!!! Stats: %v", err)
			continue
		}
		rows[m.Name] = sentRow{b, m.CumulativeBB, m.CumulativeAIEVBB}
		ev.ModelNames = append(ev.ModelNames, m.Name)
		prev, had := c.rows[m.Name]
		if had && bytes.Equal(prev.json, b) {
			continue
		}
		change := rowChange{Model: m}
		if had {
			change.CumulativeBB, change.BBFrom = curveTail(prev.bb, m.CumulativeBB)
			change.CumulativeAIEVBB, change.AIEVFrom = curveTail(prev.aiev, m.CumulativeAIEVBB)
		}
		if b, err = json.Marshal(change); err == nil {
			ev.Changed = append(ev.Changed, b)
		}
	}
	c.rows = rows
	tables := make(map[string][]byte, len(s.Tables))
	for _, t := range s.Tables {
		b, err := json.Marshal(t)
		if err != nil {
			continue
		}
		tables[t.Key] = b
		if !bytes.Equal(c.sentTabs[t.Key], b) {
			ev.Tables = append(ev.Tables, t)
		}
	}
	c.sentTabs = tables
	return ev
}

func curveTail(prev, next [][2]float64) ([][2]float64, *int) {
	if len(prev) < 2 || len(next) < 2 || prev[1][0] != next[1][0] {
		return next, nil
	}
	k := 0
	for k < len(prev) && k < len(next) && prev[k] == next[k] {
		k++
	}
	return next[k:], &k
}
