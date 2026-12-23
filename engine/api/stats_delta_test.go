package api

import (
	"encoding/json"
	"fmt"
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

func (h *heldStats) apply(t *testing.T, raw json.RawMessage) (ev statsChange, rows []rowChange) {
	t.Helper()
	if err := json.Unmarshal(raw, &ev); err != nil {
		t.Fatal(err)
	}
	for _, b := range ev.Changed {
		var r rowChange
		if err := json.Unmarshal(b, &r); err != nil {
			t.Fatal(err)
		}
		rows = append(rows, r)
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
	return ev, rows
}

func TestTheHandEndStatsMessageCarriesChangesThatRebuildTheRoundedFullStats(t *testing.T) {
	t.Parallel()
	hands := mixedHands(t, 320)
	c := scaleCache(hands[:150])
	held := &heldStats{models: map[string]stats.Model{}, tables: map[string]stats.Table{}}
	_, s := fullStats(t, c)
	for _, m := range s.Models {
		if !reflect.DeepEqual(m, roundModel(m)) {
			t.Fatalf("the first message holds %s with more digits than a change carries", m.Name)
		}
		held.models[m.Name] = m
	}
	for _, tb := range s.Tables {
		if !reflect.DeepEqual(tb, roundTable(tb)) {
			t.Fatalf("the first message holds table %s with more digits than a change carries", tb.Key)
		}
		held.tables[tb.Key] = tb
	}
	tails, wholes, ref := 0, 0, s.Scope.BigBlind
	for k, h := range hands[150:] {
		h.StartedAt = h.StartedAt.Add(time.Hour)
		seq := c.hub.seq
		c.add(h)
		c.recompute()
		raw := received(t, c.hub.since(seq, false, true))[0].Stats
		ev, rows := held.apply(t, raw)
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
		for _, r := range rows {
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

func TestAModelsSentFiguresPrintTheTenthOfTheExactSum(t *testing.T) {
	for _, bbs := range []float64{8177.399999999999, 1152.7748032791285, -8177.399999999999} {
		exact := 100 * (bbs / 775)
		curve := [][2]float64{{0, 0}, {775, bbs}}
		sent := roundModel(stats.Model{Hands: 775, BB100: exact, AIEVBB100: exact, BB100CI: &[2]float64{exact, exact}, CumulativeBB: curve, CumulativeAIEVBB: curve,
			ByPosition: map[string]stats.Position{"BTN": {BB100: exact}}})
		table := roundTable(stats.Table{Models: []stats.TableModel{{BB100: exact}}})
		end, aiev := sent.CumulativeBB[1], sent.CumulativeAIEVBB[1]
		want := fmt.Sprintf("%.1f", exact)
		for where, got := range map[string]float64{"bb/100": sent.BB100, "all-in EV bb/100": sent.AIEVBB100, "chart": end[1] / end[0] * 100, "all-in EV chart": aiev[1] / aiev[0] * 100,
			"by position": sent.ByPosition["BTN"].BB100, "per table": table.Models[0].BB100, "interval low": sent.BB100CI[0], "interval high": sent.BB100CI[1]} {
			if fmt.Sprintf("%.1f", got) != want {
				t.Errorf("%v big blinds: %s prints %.1f, want %s", bbs, where, got, want)
			}
		}
	}
}
