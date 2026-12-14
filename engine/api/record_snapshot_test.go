package api

import (
	"context"
	"path/filepath"
	"testing"
	"time"

	"github.com/rizzwareengineer/no-LLMit/engine/client"
	"github.com/rizzwareengineer/no-LLMit/engine/game"
	"github.com/rizzwareengineer/no-LLMit/engine/history"
)

type keptSaver struct{ hands []savedHand }

func (k *keptSaver) save(h *savedHand) error { k.hands = append(k.hands, *h); return nil }
func (k *keptSaver) describe() string        { return "kept" }

var savedRecordTime = time.Date(2026, 12, 1, 12, 0, 0, 0, time.UTC)

func tokenedReply(r client.LLMDecisionResponse) client.LLMDecisionResponse {
	r.TokensIn, r.TokensOut, r.ReasoningTokens, r.CostUSD = ptr(812), ptr(64), ptr(20), ptr(0.00042)
	r.UpstreamProvider, r.LatencyMs = "upstream-x", 1500
	return r
}

func savedHandOf(t *testing.T, seed int64, stacks []int, script []client.LLMDecisionResponse) history.HandRecord {
	t.Helper()
	defer func(old func(client.DecisionRequest, time.Duration) (*client.LLMDecisionResponse, error)) {
		askLLM = old
	}(askLLM)
	defer func(old string) { engineCommit = old }(engineCommit)
	engineCommit = "0123abcd"
	askLLM = func(req client.DecisionRequest, _ time.Duration) (*client.LLMDecisionResponse, error) {
		if len(script) == 0 {
			t.Fatal("script ran out")
		}
		r := script[0]
		script = script[1:]
		r.Provider, r.PromptVersion, r.Model = "test", "v1", "model-"+req.PlayerName
		return &r, nil
	}
	tbl := testTable(t)
	saver := &keptSaver{}
	tbl.saver, tbl.dailyCallCap = saver, 100
	tbl.setPace(1e-6)
	fakeClock(tbl, savedRecordTime)
	tbl.gs = game.NewGame(game.GameConfig{PlayerNames: abc[:len(stacks)], StartingStack: 1000, Stakes: game.Stakes{SmallBlind: 5, BigBlind: 10}, Seed: seed})
	for i, s := range stacks {
		tbl.gs.Players[i].Stack = s
	}

	tbl.playHand(context.Background())
	if len(script) != 0 || len(saver.hands) != 1 {
		t.Fatalf("%d replies left, %d hands saved", len(script), len(saver.hands))
	}
	h := saver.hands[0].Record
	if h.StartedAt.IsZero() || h.StartedAt.Location() != time.UTC || h.EndedAt.Before(h.StartedAt) {
		t.Fatalf("started %v, ended %v", h.StartedAt, h.EndedAt)
	}
	h.StartedAt, h.EndedAt = savedRecordTime, savedRecordTime.Add(time.Minute)
	for i := range h.Actions {
		if h.Actions[i].DecidedAt == nil {
			t.Fatalf("action %d has no decided_at", i+1)
		}
		decided := savedRecordTime.Add(time.Duration(i+1) * time.Second)
		h.Actions[i].DecidedAt = &decided
	}
	return h
}

const savedRecords = "testdata/records"

func TestTheHandRecordsTheEngineSavesAreTheSavedOnes(t *testing.T) {
	t.Run("a_showdown_with_a_side_pot", func(t *testing.T) {
		h := savedHandOf(t, 11, []int{1000, 300, 1000}, []client.LLMDecisionResponse{
			tokenedReply(reply("RAISE", 30)), reply("ALL_IN", 0), retriedCall(), reply("CALL", 0),
			reply("CHECK", 0), reply("RAISE", 200), reply("CALL", 0),
			reply("CHECK", 0), reply("CHECK", 0),
			reply("CHECK", 0), reply("CHECK", 0),
		})
		if len(h.Result.Pots) < 2 || len(h.Result.Showdown) != 3 {
			t.Fatalf("pots %+v, showdown %+v: want a side pot and three hands shown", h.Result.Pots, h.Result.Showdown)
		}
		matchesSaved(t, filepath.Join(savedRecords, "showdown_with_a_side_pot.json"), h)
	})
	t.Run("a_hand_won_by_folds", func(t *testing.T) {
		h := savedHandOf(t, 12, []int{1000, 1000, 1000}, []client.LLMDecisionResponse{
			tokenedReply(reply("RAISE", 30)), reply("FOLD", 0), reply("FOLD", 0),
		})
		if len(h.Result.Pots) != 1 || len(h.Result.Showdown) != 0 {
			t.Fatalf("pots %+v, showdown %+v: want one pot and no showdown", h.Result.Pots, h.Result.Showdown)
		}
		matchesSaved(t, filepath.Join(savedRecords, "won_by_folds.json"), h)
	})
}
