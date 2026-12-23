package api

import (
	"bytes"
	"encoding/json"
	"log"
	"math"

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

func roundTo(x float64, places int) float64 {
	p := math.Pow10(places)
	return math.Round(x*p)/p + 0
}

func roundPtr(x *float64, places int) *float64 {
	if x == nil {
		return nil
	}
	r := roundTo(*x, places)
	return &r
}

func roundCurve(pts [][2]float64) [][2]float64 {
	out := make([][2]float64, len(pts))
	for i, p := range pts {
		places := 2
		if i == len(pts)-1 {
			places = 9
		}
		out[i] = [2]float64{p[0], roundTo(p[1], places)}
	}
	return out
}

func per100(curve [][2]float64) float64 {
	end := curve[len(curve)-1]
	return 100 * (end[1] / end[0])
}

func roundStats(s stats.Stats) stats.Stats {
	for i, m := range s.Models {
		s.Models[i] = roundModel(m)
	}
	for i, t := range s.Tables {
		s.Tables[i] = roundTable(t)
	}
	return s
}

func roundModel(m stats.Model) stats.Model {
	if m.BB100CI != nil {
		m.BB100CI = &[2]float64{roundTo(m.BB100CI[0], 2), roundTo(m.BB100CI[1], 2)}
	}
	for _, p := range []**float64{&m.VPIP, &m.PFR, &m.ThreeBet, &m.AF, &m.CBet, &m.FoldToCBet, &m.WTSD, &m.WSD, &m.FoldCheckFree, &m.MissRate} {
		*p = roundPtr(*p, 4)
	}
	pos := make(map[string]stats.Position, len(m.ByPosition))
	for k, p := range m.ByPosition {
		pos[k] = stats.Position{Hands: p.Hands, VPIP: roundPtr(p.VPIP, 4), PFR: roundPtr(p.PFR, 4), BB100: roundTo(p.BB100, 2)}
	}
	m.ByPosition = pos
	m.CumulativeBB, m.CumulativeAIEVBB = roundCurve(m.CumulativeBB), roundCurve(m.CumulativeAIEVBB)
	m.BB100, m.AIEVBB100 = per100(m.CumulativeBB), per100(m.CumulativeAIEVBB)
	return m
}

func roundTable(t stats.Table) stats.Table {
	models := make([]stats.TableModel, len(t.Models))
	for i, m := range t.Models {
		m.BB100 = roundTo(m.BB100, 2)
		models[i] = m
	}
	t.Models = models
	return t
}
