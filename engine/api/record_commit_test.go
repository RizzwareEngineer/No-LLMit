package api

import (
	"encoding/json"
	"testing"

	"github.com/rizzwareengineer/no-LLMit/engine/game"
)

func dealtConfigJSON(t *testing.T) (string, map[string]any) {
	t.Helper()
	tbl := testTable(t)
	tbl.gs = game.NewGame(game.GameConfig{PlayerNames: abc, StartingStack: 1000, Stakes: game.Stakes{SmallBlind: 5, BigBlind: 10}})
	tbl.cfg = tableConfig{5, 10, 100, false}
	if _, err := tbl.dealHand(); err != nil {
		t.Fatal(err)
	}
	b, err := json.Marshal(tbl.recorder.record)
	if err != nil {
		t.Fatal(err)
	}
	var doc map[string]any
	if err := json.Unmarshal(b, &doc); err != nil {
		t.Fatal(err)
	}
	return tbl.recorder.record.Config.EngineCommit, doc["config"].(map[string]any)
}

func TestASchema2HandRecordsTheEngineCommitFromTheBuildVariable(t *testing.T) {
	t.Setenv("ENGINE_COMMIT", "from-env")
	old := engineCommit
	engineCommit = "0123abcd"
	defer func() { engineCommit = old }()
	got, cfg := dealtConfigJSON(t)
	if got != "0123abcd" || cfg["engine_commit"] != "0123abcd" {
		t.Errorf("engine_commit %q, config %v", got, cfg)
	}
}
