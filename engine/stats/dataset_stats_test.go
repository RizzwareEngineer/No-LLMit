package stats

import (
	"encoding/json"
	"flag"
	"os"
	"path/filepath"
	"testing"

	"github.com/rizzwareengineer/no-LLMit/engine/history"
)

var updateSaved = flag.Bool("update", false, "rewrite the saved statistics of the dataset's test hands instead of comparing with them")

type savedStats struct {
	Hands     int     `json:"hands"`
	BB100     float64 `json:"bb100"`
	AIEVBB100 float64 `json:"aiev_bb100"`
}

func datasetHands(t *testing.T) []history.HandRecord {
	t.Helper()
	f, err := os.Open("../../dataset/tests/fixtures/mock/hands.jsonl")
	if err != nil {
		t.Fatal(err)
	}
	defer f.Close()
	hands, err := history.ReadHands(f)
	if err != nil {
		t.Fatal(err)
	}
	files, err := filepath.Glob("../api/testdata/records/*.json")
	if err != nil || len(hands) == 0 || len(files) == 0 {
		t.Fatalf("%d mock hands, %d saved records, %v", len(hands), len(files), err)
	}
	for _, file := range files {
		b, err := os.ReadFile(file)
		if err != nil {
			t.Fatal(err)
		}
		var saved struct {
			Hand json.RawMessage `json:"p_hand"`
		}
		if err := json.Unmarshal(b, &saved); err != nil {
			t.Fatal(err)
		}
		h, err := history.ReadHand(saved.Hand)
		if err != nil {
			t.Fatal(err)
		}
		hands = append(hands, h)
	}
	return hands
}

func TestTheStatsTheDatasetIsCheckedAgainstAreTheEngines(t *testing.T) {
	const path = "../../dataset/tests/fixtures/engine_stats.json"
	built := map[string]savedStats{}
	for _, m := range Compute(datasetHands(t)).Models {
		built[m.Name] = savedStats{m.Hands, m.BB100, m.AIEVBB100}
	}
	if *updateSaved {
		b, err := json.MarshalIndent(built, "", "  ")
		if err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(path, append(b, '\n'), 0o644); err != nil {
			t.Fatal(err)
		}
		return
	}
	b, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	var saved map[string]savedStats
	if err := json.Unmarshal(b, &saved); err != nil {
		t.Fatal(err)
	}
	if len(saved) != len(built) {
		t.Errorf("%d players saved, %d in the hands", len(saved), len(built))
	}
	for name, want := range built {
		if got := saved[name]; got.Hands != want.Hands || round(got.BB100, exactPlaces) != want.BB100 || round(got.AIEVBB100, exactPlaces) != want.AIEVBB100 {
			t.Errorf("%s: saved %+v, the engine reports %+v; if the hands changed, run go test ./stats -run '%s' -update from engine/", name, got, want, t.Name())
		}
	}
}
