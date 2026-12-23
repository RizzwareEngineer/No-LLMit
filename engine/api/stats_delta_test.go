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

func lastStatsPayload(t *testing.T, c *statsCache, since uint64) json.RawMessage {
	t.Helper()
	var last json.RawMessage
	for _, f := range c.hub.since(since, false).frames {
		for _, m := range parseFrames(t, f) {
			if m.Type == MsgStats {
				last = m.Payload
			}
		}
	}
	return last
}

func TestTheHandEndStatsMessageCarriesRoundedChangesThatRebuildTheRows(t *testing.T) {
	t.Parallel()
	hands := mixedHands(t, 320)
	c := scaleCache(hands[:150])
	held := &heldStats{models: map[string]stats.Model{}, tables: map[string]stats.Table{}}
	var s stats.Stats
	json.Unmarshal(c.all.json, &s)
	for _, m := range s.Models {
		held.models[m.Name] = roundModel(m)
	}
	for _, tb := range s.Tables {
		held.tables[tb.Key] = roundTable(tb)
	}
	tails, wholes, ref := 0, 0, s.Scope.BigBlind
	for k, h := range hands[150:] {
		h.StartedAt = h.StartedAt.Add(time.Hour)
		seq := c.hub.since(0, true).seq
		c.add(h)
		c.recompute()
		raw := lastStatsPayload(t, c, seq)
		ev, rows := held.apply(t, raw)
		var now stats.Stats
		json.Unmarshal(c.all.json, &now)
		for _, m := range now.Models {
			if want := roundModel(m); !reflect.DeepEqual(held.models[m.Name], want) {
				t.Fatalf("hand %d: %s rebuilt from the changes differs from the rounded row", k, m.Name)
			}
		}
		for _, tb := range now.Tables {
			if want := roundTable(tb); !reflect.DeepEqual(held.tables[tb.Key], want) {
				t.Fatalf("hand %d: table %s rebuilt from the changes differs", k, tb.Key)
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
	c.hub.mu.RLock()
	full := parseFrames(t, c.hub.stats)[0]
	c.hub.mu.RUnlock()
	if full.Type != MsgStats || string(full.Payload) != string(c.all.json) {
		t.Error("the stream's full stats differ from GET /api/stats")
	}
}
