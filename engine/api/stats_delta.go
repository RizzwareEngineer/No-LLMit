package api

import (
	"reflect"
	"slices"

	"github.com/rizzwareengineer/no-LLMit/engine/stats"
)

type statsChange struct {
	stats.Stats
	Models     []stats.Model `json:"models,omitempty"`
	Tables     []stats.Table `json:"tables,omitempty"`
	ModelNames []string      `json:"model_names"`
	Changed    []rowChange   `json:"changed"`
}

type rowChange struct {
	stats.Model
	BBFrom   *int `json:"cumulative_bb_from,omitempty"`
	AIEVFrom *int `json:"cumulative_aiev_bb_from,omitempty"`
}

func changeBetween(was, now stats.Stats) statsChange {
	change := statsChange{Stats: now, ModelNames: []string{}, Changed: []rowChange{}}
	for _, m := range now.Models {
		change.ModelNames = append(change.ModelNames, m.Name)
		row := rowChange{Model: m}
		if i := slices.IndexFunc(was.Models, func(sent stats.Model) bool { return sent.Name == m.Name }); i >= 0 {
			sent := was.Models[i]
			if reflect.DeepEqual(sent, m) {
				continue
			}
			row.CumulativeBB, row.BBFrom = curveTail(sent.CumulativeBB, m.CumulativeBB)
			row.CumulativeAIEVBB, row.AIEVFrom = curveTail(sent.CumulativeAIEVBB, m.CumulativeAIEVBB)
		}
		change.Changed = append(change.Changed, row)
	}
	for _, t := range now.Tables {
		if !slices.ContainsFunc(was.Tables, func(sent stats.Table) bool { return reflect.DeepEqual(sent, t) }) {
			change.Tables = append(change.Tables, t)
		}
	}
	return change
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
