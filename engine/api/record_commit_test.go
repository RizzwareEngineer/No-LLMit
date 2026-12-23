package api

import (
	"encoding/json"
	"testing"

	"github.com/rizzwareengineer/no-LLMit/engine/game"
)

func dealtConfigJSON(t *testing.T, cfg Config) (string, map[string]any) {
	t.Helper()
	tbl := testTable(t)
	tbl.floor = newFloor(cfg, nil, nil)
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

func TestTheEngineCommitComesFromTheBuildThenFromEachVariable(t *testing.T) {
	built := engineCommit
	defer func() { engineCommit = built }()
	for _, c := range []struct{ built, engine, railway, want string }{
		{"0123abcd", "from-env", "from-railway", "0123abcd"},
		{"", "from-env", "from-railway", "from-env"},
		{"", "", "from-railway", "from-railway"},
		{"", "", "", vcsRevision()},
	} {
		engineCommit = c.built
		loaded, err := LoadConfig(from(map[string]string{"ENGINE_COMMIT": c.engine, "RAILWAY_GIT_COMMIT_SHA": c.railway}))
		if err != nil {
			t.Fatal(err)
		}
		got, cfg := dealtConfigJSON(t, loaded)
		if got != c.want || cfg["engine_commit"] != c.want {
			t.Errorf("%+v: engine_commit %q, config %v", c, got, cfg)
		}
	}
}
