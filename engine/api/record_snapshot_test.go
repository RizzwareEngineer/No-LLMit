package api

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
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

type scriptedHand struct {
	name           string
	number, button int
	startedAt      time.Time
	seed           int64
	stacks         []int
	script         []client.LLMDecisionResponse
}

func countedAttempt(n int, action string, amount int, problemCode, problem string, tokensIn int, cost *float64) client.Attempt {
	raw, parsed := "I am not sure what to do here.", (*history.AttemptMove)(nil)
	if action != "" {
		raw = fmt.Sprintf("ACTION: %s\nAMOUNT: %d\nREASON: because", action, amount)
		parsed = &history.AttemptMove{Action: action, Amount: ptr(amount), Reason: "because"}
	}
	a := attempt(n, raw, problemCode, problem, parsed)
	a.GenerationID, a.UpstreamProvider, a.FinishReason = ptr(fmt.Sprintf("gen-%d-%d", tokensIn, n)), ptr("upstream-x"), ptr("stop")
	a.TokensIn, a.TokensOut, a.ReasoningTokens, a.CostUSD = ptr(tokensIn), ptr(tokensIn/4), ptr(tokensIn/8), cost
	if n > 1 {
		a.CachedTokens = ptr(256)
	}
	return a
}

func move(action string, amount int) client.LLMDecisionResponse {
	r := withAttempts(reply(action, amount), countedAttempt(1, action, amount, "", "", 812, ptr(0.00042)))
	r.TokensIn, r.TokensOut, r.ReasoningTokens, r.CostUSD, r.UpstreamProvider = ptr(812), ptr(203), ptr(101), ptr(0.00042), "upstream-x"
	return r
}

func secondTry(final client.LLMDecisionResponse, first, second client.Attempt) client.LLMDecisionResponse {
	r := withAttempts(final, first, second)
	r.Retried, r.RetryPrompt, r.Raw = true, "That reply wasn't legal: "+*first.Problem, *first.Raw+"\n\n--- retry ---\n"+*second.Raw
	r.TokensIn, r.TokensOut = ptr(*first.TokensIn+*second.TokensIn), ptr(*first.TokensOut+*second.TokensOut)
	r.ReasoningTokens, r.CostUSD, r.UpstreamProvider = ptr(*first.ReasoningTokens+*second.ReasoningTokens), first.CostUSD, "upstream-x"
	if first.CostUSD != nil && second.CostUSD != nil {
		r.CostUSD = ptr(*first.CostUSD + *second.CostUSD)
	}
	return r
}

func timedOut() client.LLMDecisionResponse {
	a := client.Attempt{}
	a.Attempt, a.TimedOut, a.LatencyMs, a.ProblemCode, a.Problem, a.Error = 1, true, ptr(45000), ptr("timeout"), ptr("no reply in 45 s"), ptr("no reply in 45 s")
	r := withAttempts(client.LLMDecisionResponse{Status: history.StatusTimeout, Error: "no reply in 45 s"}, a)
	r.LatencyMs = 45000
	return r
}

func savedHandOf(t *testing.T, s scriptedHand) rpcBody {
	t.Helper()
	defer func(old func(client.DecisionRequest, time.Duration) (*client.LLMDecisionResponse, error)) {
		askLLM = old
	}(askLLM)
	defer func(old func(client.DecisionRequest) (string, error)) { renderPrompt = old }(renderPrompt)
	defer func(old string) { engineCommit = old }(engineCommit)
	engineCommit = "0123abcd"
	renderPrompt = func(req client.DecisionRequest) (string, error) {
		return fmt.Sprintf("You are Player %d (%s). Pot %d, %d to call.", req.Seat+1, req.Position, req.Pot, req.ToCall), nil
	}
	script := s.script
	askLLM = func(req client.DecisionRequest, _ time.Duration) (*client.LLMDecisionResponse, error) {
		if len(script) == 0 {
			t.Fatal("script ran out")
		}
		r := script[0]
		script = script[1:]
		if r.Status == history.StatusServiceError {
			return nil, errors.New(r.Error)
		}
		r.Provider, r.PromptVersion, r.Model = "test", "c8afdf7", "model-"+req.PlayerName
		return &r, nil
	}
	tbl := testTable(t)
	kept := &keptSaver{}
	tbl.id, tbl.saver, tbl.dailyCallCap = "tbl_5c4e2a7f91d03b68", kept, 100
	tbl.setPace(1e-6)
	fakeClock(tbl, s.startedAt)
	tbl.gs = game.NewGame(game.GameConfig{PlayerNames: []string{"A", "B", "C", "D", "E", "F", "G"}[:len(s.stacks)], StartingStack: 1000, Stakes: game.Stakes{SmallBlind: 5, BigBlind: 10}, Seed: s.seed})
	for i, stack := range s.stacks {
		tbl.gs.Players[i].Stack = stack
	}
	tbl.gs.HandNumber, tbl.gs.ButtonIdx = s.number-1, s.button
	if s.number > 1 {
		tbl.gs.ButtonIdx = (s.button + len(s.stacks) - 1) % len(s.stacks)
	}

	tbl.playHand(context.Background())
	if len(script) != 0 || len(kept.hands) != 1 {
		t.Fatalf("%d replies left, %d hands saved", len(script), len(kept.hands))
	}
	saved := kept.hands[0]
	h := &saved.Record
	if h.StartedAt.IsZero() || h.StartedAt.Location() != time.UTC || h.EndedAt.Before(h.StartedAt) {
		t.Fatalf("started %v, ended %v", h.StartedAt, h.EndedAt)
	}
	h.StartedAt, h.EndedAt = s.startedAt, s.startedAt.Add(time.Minute)
	for i := range h.Actions {
		if h.Actions[i].DecidedAt == nil {
			t.Fatalf("action %d has no decided_at", i+1)
		}
		decided := s.startedAt.Add(time.Duration(i+1) * time.Second)
		h.Actions[i].DecidedAt = &decided
	}
	stubPromptInfo(t, client.PromptInfo{PromptVersion: "c8afdf7", SystemPrompt: "You are an expert No-Limit Texas Hold'em player.", Provider: "test",
		Settings: json.RawMessage(`{"temperature":0.7,"max_tokens":1536,"reasoning_max_tokens":1024,"turn_budget_s":45,"retry_limit":1}`)})
	database, posts := fakeSupabase(t)
	if err := database.save(&saved); err != nil || len(*posts) != 1 {
		t.Fatalf("%d saves, %v", len(*posts), err)
	}
	return (*posts)[0]
}

const savedRecords = "testdata/records"

var scriptedHands = []scriptedHand{
	{
		name: "a_second_try_and_an_unreadable_reply", number: 1, button: 0, seed: 1, stacks: []int{1000, 1000, 1000},
		startedAt: time.Date(2026, 12, 2, 10, 21, 0, 0, time.UTC),
		script: []client.LLMDecisionResponse{
			move("RAISE", 30),
			secondTry(reply("CALL", 0),
				countedAttempt(1, "CHECK", 0, "check_facing_bet", "there is 25 to call, so check is not legal", 460, ptr(0.0001)),
				countedAttempt(2, "CALL", 0, "", "", 540, ptr(0.00012))),
			secondTry(client.LLMDecisionResponse{Status: history.StatusUnparseable},
				countedAttempt(1, "", 0, "no_action", "no ACTION line was found", 480, ptr(0.00011)),
				countedAttempt(2, "", 0, "no_action", "no ACTION line was found", 560, nil)),
			move("CHECK", 0), move("RAISE", 40), move("CALL", 0),
			move("CHECK", 0), move("CHECK", 0),
			move("CHECK", 0), move("CHECK", 0),
		},
	},
	{
		name: "won_by_folds_after_a_service_error", number: 2, button: 1, seed: 11, stacks: []int{930, 1080, 990},
		startedAt: time.Date(2026, 12, 2, 10, 23, 0, 0, time.UTC),
		script: []client.LLMDecisionResponse{
			move("RAISE", 30),
			{Status: history.StatusServiceError, Error: "connection refused"},
			secondTry(reply("CHECK", 0),
				countedAttempt(1, "", 0, "no_action", "no ACTION line was found", 470, ptr(0.0001)),
				countedAttempt(2, "CHECK", 0, "", "", 550, ptr(0.00012))),
		},
	},
	{
		name: "all_in_over_a_shorter_all_in", number: 3, button: 0, seed: 24, stacks: []int{700, 300, 1000},
		startedAt: time.Date(2026, 12, 2, 10, 25, 0, 0, time.UTC),
		script:    []client.LLMDecisionResponse{move("RAISE", 40), move("ALL_IN", 0), move("RAISE", 1000), move("CALL", 0)},
	},
	{
		name: "a_split_side_pot_with_an_odd_chip_after_a_timeout", number: 4, button: 0, seed: 32, stacks: []int{1000, 1000, 4, 0},
		startedAt: time.Date(2026, 12, 2, 3, 30, 0, 0, time.UTC),
		script: []client.LLMDecisionResponse{
			move("CALL", 0), move("CALL", 0), timedOut(),
			move("CHECK", 0), move("CHECK", 0),
			move("CHECK", 0), move("CHECK", 0),
			move("CHECK", 0), move("CHECK", 0),
		},
	},
	{
		name: "a_side_pot_and_a_fold_on_every_street", number: 5, button: 0, seed: 41, stacks: []int{1000, 1000, 1000, 120, 1000, 400, 1000},
		startedAt: time.Date(2026, 12, 3, 12, 0, 0, 0, time.UTC),
		script: []client.LLMDecisionResponse{
			move("RAISE", 30), move("CALL", 0), move("CALL", 0), move("CALL", 0), move("CALL", 0), move("CALL", 0), move("FOLD", 0),
			move("CHECK", 0), move("ALL_IN", 0), move("CALL", 0), move("CALL", 0), move("CALL", 0), move("CALL", 0), move("FOLD", 0),
			move("RAISE", 100), move("CALL", 0), move("CALL", 0), move("FOLD", 0),
			move("RAISE", 300), move("CALL", 0), move("FOLD", 0),
		},
	},
}

func TestTheHandsTheEngineSavesAreTheSavedOnes(t *testing.T) {
	for _, s := range scriptedHands {
		t.Run(s.name, func(t *testing.T) {
			matchesSaved(t, filepath.Join(savedRecords, s.name+".json"), savedHandOf(t, s))
		})
	}
}
