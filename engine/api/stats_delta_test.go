package api

import (
	"encoding/json"
	"reflect"
	"strings"
	"testing"
	"time"

	"github.com/rizzwareengineer/no-LLMit/engine/stats"
)

type heldStats struct {
	models map[string]stats.Model
	tables map[string]stats.Table
}

func (h *heldStats) apply(t *testing.T, raw json.RawMessage) statsChange {
	t.Helper()
	var ev statsChange
	if err := json.Unmarshal(raw, &ev); err != nil {
		t.Fatal(err)
	}
	for _, r := range ev.Changed {
		was := h.models[r.Name]
		m := r.Model
		if r.BBFrom != nil {
			m.CumulativeBB = append(append([][2]float64{}, was.CumulativeBB[:*r.BBFrom]...), r.CumulativeBB...)
		}
		if r.AIEVFrom != nil {
			m.CumulativeAIEVBB = append(append([][2]float64{}, was.CumulativeAIEVBB[:*r.AIEVFrom]...), r.CumulativeAIEVBB...)
		}
		h.models[r.Name] = m
	}
	for _, tb := range ev.Tables {
		h.tables[tb.Key] = tb
	}
	return ev
}

func TestTheHandEndStatsMessageCarriesChangesThatRebuildTheRoundedFullStats(t *testing.T) {
	t.Parallel()
	hands := mixedHands(t, 320)
	c := scaleCache(hands[:150])
	held := &heldStats{models: map[string]stats.Model{}, tables: map[string]stats.Table{}}
	_, s := fullStats(t, c)
	for _, m := range s.Models {
		held.models[m.Name] = m
	}
	for _, tb := range s.Tables {
		held.tables[tb.Key] = tb
	}
	tails, wholes, ref := 0, 0, s.Scope.BigBlind
	for k, h := range hands[150:] {
		h.StartedAt = h.StartedAt.Add(time.Hour)
		seq := c.hub.seq
		c.add(h)
		c.recompute()
		raw := received(t, c.hub.since(seq, false, true))[0].Stats
		ev := held.apply(t, raw)
		_, now := fullStats(t, c)
		for _, m := range now.Models {
			if !reflect.DeepEqual(held.models[m.Name], m) {
				t.Fatalf("hand %d: %s rebuilt from the changes differs from the full stats", k, m.Name)
			}
		}
		for _, tb := range now.Tables {
			if !reflect.DeepEqual(held.tables[tb.Key], tb) {
				t.Fatalf("hand %d: table %s rebuilt from the changes differs from the full stats", k, tb.Key)
			}
		}
		sameBlind := now.Scope.BigBlind == ref
		ref = now.Scope.BigBlind
		if sameBlind && len(ev.Tables) > 1 {
			t.Fatalf("hand %d at %q sent %d tables", k, h.TableKey, len(ev.Tables))
		}
		seated := map[string]bool{}
		for _, p := range h.Seats {
			seated[p.Name] = true
		}
		for _, r := range ev.Changed {
			if sameBlind && !seated[r.Name] {
				t.Fatalf("hand %d sent %s, who did not play it", k, r.Name)
			}
			if r.BBFrom != nil {
				tails++
			} else {
				wholes++
			}
		}
		names := make([]string, len(now.Models))
		for i, m := range now.Models {
			names[i] = m.Name
		}
		if !reflect.DeepEqual(ev.ModelNames, names) {
			t.Fatalf("hand %d: model_names %v, the stats list %v", k, ev.ModelNames, names)
		}
		if strings.Contains(string(raw), `"seated":null`) {
			t.Fatal("seated went missing")
		}
	}
	if tails == 0 || wholes == 0 {
		t.Errorf("%d curve tails and %d whole curves; want both, the stride changes at 200 hands", tails, wholes)
	}
}

func TestAChangeHoldsTheNewEndOfEachCurveAndTheWholeCurveWhenItsStepChanged(t *testing.T) {
	model := func(name string, step, hands int) stats.Model {
		m := stats.Model{Name: name, Hands: hands}
		for hand := 0; hand <= hands; hand += step {
			m.CumulativeBB = append(m.CumulativeBB, [2]float64{float64(hand), float64(hand)})
			m.CumulativeAIEVBB = append(m.CumulativeAIEVBB, [2]float64{float64(hand), float64(2 * hand)})
		}
		return m
	}
	was := stats.Stats{Models: []stats.Model{model("played", 1, 5), model("sat out", 1, 5), model("at a new step", 1, 5)}}
	now := stats.Stats{Models: []stats.Model{model("at a new step", 2, 6), model("played", 1, 6), model("sat out", 1, 5), model("new", 1, 2)}}
	change := changeBetween(was, now)
	if want := []string{"at a new step", "played", "sat out", "new"}; !reflect.DeepEqual(change.ModelNames, want) {
		t.Errorf("model names %v, want %v", change.ModelNames, want)
	}
	from := 6
	end := model("played", 1, 6)
	end.CumulativeBB, end.CumulativeAIEVBB = end.CumulativeBB[from:], end.CumulativeAIEVBB[from:]
	if want := []rowChange{{Model: now.Models[0]}, {end, &from, &from}, {Model: now.Models[3]}}; !reflect.DeepEqual(change.Changed, want) {
		t.Errorf("changed %+v, want %+v", change.Changed, want)
	}
}
