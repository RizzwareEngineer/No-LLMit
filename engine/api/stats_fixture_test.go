package api

import (
	"encoding/json"
	"net/http"
	"reflect"
	"testing"

	"github.com/rizzwareengineer/no-LLMit/engine/history"
	"github.com/rizzwareengineer/no-LLMit/engine/stats"
)

const (
	fixtureClaude = "Claude Haiku 5.5"
	fixtureGPT    = "GPT-OSS 20B"
	fixtureGemma  = "Gemma 3 12B"
	fixtureLlama  = "Llama 3.1 8B"
)

func fixtureHandFile(t *testing.T) []history.HandRecord {
	t.Helper()
	hands, err := loadHandFile("../stats/testdata/fixture_hands.jsonl")
	if err != nil || len(hands) != 8 {
		t.Fatalf("the engine's hand file loader read %d fixture hands, %v; want 8", len(hands), err)
	}
	return hands
}

func fixtureCache(t *testing.T, hands []history.HandRecord) *statsCache {
	t.Helper()
	c := newTestCache(nil)
	c.hub = newHub()
	c.seated = []string{fixtureClaude, fixtureGPT, fixtureGemma, fixtureLlama}
	c.tables = []*Table{
		{cfg: tableConfig{5, 10, 200}, seated: []string{fixtureClaude, fixtureGPT, fixtureGemma}},
		{cfg: tableConfig{10, 20, 200}, seated: []string{fixtureClaude, fixtureGPT, fixtureLlama}},
	}
	c.replace(hands)
	c.recompute()
	return c
}

func modelNames(s stats.Stats) []string {
	var out []string
	for _, m := range s.Models {
		out = append(out, m.Name)
	}
	return out
}

func TestStatsServeTheFixtureHandFile(t *testing.T) {
	c := fixtureCache(t, fixtureHandFile(t))
	code, all := c.get("/api/stats")
	t.Run("the combined stats count both tables at the big blind most hands were played at", func(t *testing.T) {
		if code != http.StatusOK || all.Scope != (stats.Scope{TableID: "", PromptVersion: "fixture1", BigBlind: 10, Hands: 8, Sessions: 2}) {
			t.Errorf("%d, scope %+v", code, all.Scope)
		}
	})
	t.Run("the combined stats carry the lineup and are not partial after one recompute", func(t *testing.T) {
		if !reflect.DeepEqual(all.Seated, c.seated) || all.Partial {
			t.Errorf("seated %v partial %v", all.Seated, all.Partial)
		}
	})
	t.Run("the combined models are ordered by net chips most first", func(t *testing.T) {
		if got := modelNames(all); !reflect.DeepEqual(got, []string{fixtureGPT, fixtureLlama, fixtureGemma, fixtureClaude}) {
			t.Errorf("order %v", got)
		}
	})
	t.Run("the combined net chips and bb/100 are the hand-computed ones", func(t *testing.T) {
		want := map[string][2]float64{fixtureGPT: {785, 981.25}, fixtureLlama: {85, 850.0 / 3}, fixtureGemma: {-400, -800}, fixtureClaude: {-470, -587.5}}
		for _, m := range all.Models {
			w := want[m.Name]
			if float64(m.NetChips) != w[0] || !closeEnough(m.BB100, w[1]) {
				t.Errorf("%s net %d bb100 %v, want %v", m.Name, m.NetChips, m.BB100, w)
			}
		}
	})
	t.Run("one table's stats count its own hands at its own big blind", func(t *testing.T) {
		code, hi := c.get("/api/stats?table=10-20-200bb")
		if code != http.StatusOK || hi.Scope != (stats.Scope{TableID: "10-20-200bb", PromptVersion: "fixture1", BigBlind: 20, Hands: 3, Sessions: 1}) {
			t.Errorf("%d, scope %+v", code, hi.Scope)
		}
		if got := modelNames(hi); !reflect.DeepEqual(got, []string{fixtureGPT, fixtureLlama, fixtureClaude}) || !reflect.DeepEqual(hi.Seated, c.tables[1].seated) {
			t.Errorf("order %v seated %v", got, hi.Seated)
		}
	})
}

func closeEnough(a, b float64) bool { return a-b < 1e-9 && b-a < 1e-9 }

func TestTableStatsIsEachTablesProfitAndLossByNetChipsMostFirst(t *testing.T) {
	c := fixtureCache(t, fixtureHandFile(t))
	snap := c.hub.since(0, true)
	t.Run("the 5/10 table: GPT +320 chips at 640 bb/100, Claude +80 at 160, Gemma -400 at -800 over 5 hands", func(t *testing.T) {
		want := `{"hands":5,"models":[{"name":"GPT-OSS 20B","hands":5,"net_chips":320,"bb100":640},{"name":"Claude Haiku 5.5","hands":5,"net_chips":80,"bb100":160},{"name":"Gemma 3 12B","hands":5,"net_chips":-400,"bb100":-800}]}`
		if got := string(snap.tableStats["5-10-200bb"]); got != want {
			t.Errorf("table_stats\n%s\nwant\n%s", got, want)
		}
	})
	t.Run("the 10/20 table: GPT +930 at 1550 bb/100, Llama +170 at 283.33, Claude -1100 at -1833.33 over 3 hands, bb/100 to two places", func(t *testing.T) {
		want := `{"hands":3,"models":[{"name":"GPT-OSS 20B","hands":3,"net_chips":930,"bb100":1550},{"name":"Llama 3.1 8B","hands":3,"net_chips":170,"bb100":283.33},{"name":"Claude Haiku 5.5","hands":3,"net_chips":-1100,"bb100":-1833.33}]}`
		if got := string(snap.tableStats["10-20-200bb"]); got != want {
			t.Errorf("table_stats\n%s\nwant\n%s", got, want)
		}
	})
	t.Run("the stream sends each table's table_stats once", func(t *testing.T) {
		sent := map[string]int{}
		for _, f := range c.hub.since(0, false).frames {
			for _, m := range parseFrames(t, f) {
				if m.Type == MsgTableStats {
					sent[m.Table]++
				}
			}
		}
		if !reflect.DeepEqual(sent, map[string]int{"5-10-200bb": 1, "10-20-200bb": 1}) {
			t.Errorf("table_stats sent %v", sent)
		}
	})
}

func TestTheStreamsStatsEventNamesEveryModelInOrderAndCarriesTheRowsThatChanged(t *testing.T) {
	hands := fixtureHandFile(t)
	c := fixtureCache(t, hands[:7])
	c.add(hands[7])
	c.recompute()
	var last json.RawMessage
	for _, f := range c.hub.since(0, false).frames {
		for _, m := range parseFrames(t, f) {
			if m.Type == MsgStats {
				last = m.Payload
			}
		}
	}
	var ev struct {
		ModelNames []string      `json:"model_names"`
		Changed    []stats.Model `json:"changed"`
		Models     []stats.Model `json:"models"`
		Scope      stats.Scope   `json:"scope"`
	}
	if err := json.Unmarshal(last, &ev); err != nil {
		t.Fatal(err)
	}
	t.Run("model names list every model by net chips most first", func(t *testing.T) {
		if !reflect.DeepEqual(ev.ModelNames, []string{fixtureGPT, fixtureLlama, fixtureGemma, fixtureClaude}) {
			t.Errorf("model names %v", ev.ModelNames)
		}
	})
	t.Run("only the models dealt in the last hand changed, in the same order", func(t *testing.T) {
		var got []string
		for _, m := range ev.Changed {
			got = append(got, m.Name)
		}
		if !reflect.DeepEqual(got, []string{fixtureGPT, fixtureGemma, fixtureClaude}) || ev.Models != nil || ev.Scope.Hands != 8 {
			t.Errorf("changed %v, models %v, hands %d", got, ev.Models, ev.Scope.Hands)
		}
	})
	t.Run("a changed row carries the new totals", func(t *testing.T) {
		if len(ev.Changed) != 3 || ev.Changed[2].NetChips != -470 || ev.Changed[0].NetChips != 785 || ev.Changed[1].NetChips != -400 {
			t.Errorf("changed %+v", ev.Changed)
		}
	})
}

func TestOneTablesTimelineCountsOnlyItsHands(t *testing.T) {
	c := fixtureCache(t, fixtureHandFile(t))
	_, tl := c.getTimeline("/api/stats/timeline?table=5-10-200bb")
	t.Run("the 5/10 table seats Claude, GPT and Gemma for all five hands", func(t *testing.T) {
		if tl.Hands != 5 || !reflect.DeepEqual(tl.Models, []string{fixtureClaude, fixtureGPT, fixtureGemma}) || !reflect.DeepEqual(tl.Lineups, [][]int{{1, 0, 1, 2}}) {
			t.Errorf("hands %d models %v lineups %v", tl.Hands, tl.Models, tl.Lineups)
		}
	})
	t.Run("its matchup rows are the running nets of its own hands", func(t *testing.T) {
		want := [][4]int{{1, 0, 2, 30}, {2, 1, 2, 390}, {3, 0, 1, 50}, {4, 1, 2, -30}, {5, 0, 2, 5}, {5, 1, 2, 5}}
		if !reflect.DeepEqual(tl.Matchups.Rows, want) {
			t.Errorf("matchups %v, want %v", tl.Matchups.Rows, want)
		}
	})
}
