package api

import (
	"errors"
	"reflect"
	"testing"
	"time"

	"github.com/rizzwareengineer/no-LLMit/engine/client"
	"github.com/rizzwareengineer/no-LLMit/engine/game"
	"github.com/rizzwareengineer/no-LLMit/engine/history"
)

func TestTheRowAndTheSavedHandHoldTheSameDecision(t *testing.T) {
	defer func(old func(client.DecisionRequest, time.Duration) (*client.LLMDecisionResponse, error)) {
		askLLM = old
	}(askLLM)
	noText := func(n int) client.Attempt {
		a := client.Attempt{}
		a.Attempt, a.TimedOut = n, true
		return a
	}
	unread := func(n int, raw string) client.Attempt {
		return attempt(n, raw, "no_action", "no ACTION line was found", nil)
	}
	check := &history.AttemptMove{Action: "CHECK", Amount: ptr(0), Reason: "because"}
	illegalCheck := func(n int, raw string) client.Attempt {
		return attempt(n, raw, "check_facing_bet", "there is 195 to call, so check is not legal", check)
	}
	second := func(r client.LLMDecisionResponse, attempts ...client.Attempt) client.LLMDecisionResponse {
		r = withAttempts(r, attempts...)
		r.Retried = true
		return r
	}
	parsed := func(action string, amount int) *history.ParsedAction {
		return &history.ParsedAction{Action: action, Amount: amount, Reason: "because"}
	}
	illegal := reply("CHECK", 0)
	illegal.Status = history.StatusIllegal
	legal := []game.LLMValidAction{{Type: "FOLD"}, {Type: "CALL", Amount: 195}, {Type: "ALL-IN", Amount: 200}}

	for _, c := range []struct {
		name    string
		reply   client.LLMDecisionResponse
		err     error
		parsed  *history.ParsedAction
		replies []string
		status  string
		applied string
	}{
		{"a move that was played, a call for the whole stack", withAttempts(reply("CALL", 0), attempt(1, "**ACTION:** call 195", "", "", nil)), nil,
			parsed("CALL", 0), []string{"**ACTION:** call 195"}, "ok", "ALL_IN"},
		{"an unreadable reply with a second try", second(reply("FOLD", 0), unread(1, "hmm"), attempt(2, "ACTION: fold", "", "", nil)), nil,
			parsed("FOLD", 0), []string{"hmm", "ACTION: fold"}, "ok", "FOLD"},
		{"an unreadable reply after an illegal one", second(client.LLMDecisionResponse{Status: history.StatusUnparseable}, illegalCheck(1, "ACTION: check"), unread(2, "hmm")), nil,
			nil, []string{"ACTION: check", "hmm"}, "unparseable", "FOLD"},
		{"an illegal reply", second(illegal, illegalCheck(1, "ACTION: check"), illegalCheck(2, "action: Check")), nil,
			parsed("CHECK", 0), []string{"ACTION: check", "action: Check"}, "illegal", "FOLD"},
		{"a time-out on the second try", second(illegal, illegalCheck(1, "ACTION: check"), noText(2)), nil,
			parsed("CHECK", 0), []string{"ACTION: check"}, "illegal", "FOLD"},
		{"a time-out on the first try", withAttempts(client.LLMDecisionResponse{Status: history.StatusTimeout}, noText(1)), nil,
			nil, nil, "timeout", "FOLD"},
		{"a reply that is empty text", second(reply("FOLD", 0), unread(1, ""), attempt(2, "ACTION: fold", "", "", nil)), nil,
			parsed("FOLD", 0), []string{"", "ACTION: fold"}, "ok", "FOLD"},
		{"a refusal by the engine", withAttempts(reply("RAISE", 400), attempt(1, "ACTION: raise to 400", "", "", nil)), nil,
			parsed("RAISE", 400), []string{"ACTION: raise to 400"}, "engine_rejected", "FOLD"},
		{"a service that did not answer", client.LLMDecisionResponse{}, errors.New("connection refused"),
			nil, nil, "service_error", "FOLD"},
	} {
		t.Run(c.name, func(t *testing.T) {
			tbl := testTable(t)
			tbl.pace = 1e-6
			tbl.gs = dealtWithStacks(t, 1000, 200, 1000)
			if err := tbl.gs.ProcessAction(game.Action{Type: game.ActionRaise, Amount: 200, PlayerIdx: 0}); err != nil {
				t.Fatal(err)
			}
			tbl.recorder = newHandRecorder(tbl.gs, tbl.id, "", nil)
			askLLM = func(client.DecisionRequest, time.Duration) (*client.LLMDecisionResponse, error) {
				if turn := shownRow(t, tbl.hub, tbl.cfg.key()).Turn; !reflect.DeepEqual(turn.LegalActions, legal) || turn.Move != nil {
					t.Errorf("while the model thinks the row holds %+v, want the legal moves %+v and no move", turn, legal)
				}
				if c.err != nil {
					return nil, c.err
				}
				r := c.reply
				return &r, nil
			}
			tbl.playTurn("")

			turn := shownRow(t, tbl.hub, tbl.cfg.key()).Turn
			saved, prompt := tbl.recorder.record.Actions[0], tbl.recorder.prompts[0]
			var savedReplies []string
			for _, a := range prompt.Attempts {
				if a.Raw != nil {
					savedReplies = append(savedReplies, *a.Raw)
				}
			}
			if !reflect.DeepEqual(turn.LegalActions, legal) || !reflect.DeepEqual(saved.LegalActions, legal) {
				t.Errorf("legal moves: row %+v, saved %+v, want %+v", turn.LegalActions, saved.LegalActions, legal)
			}
			if !reflect.DeepEqual(turn.Move.Parsed, c.parsed) || !reflect.DeepEqual(saved.Parsed, c.parsed) {
				t.Errorf("parsed move: row %+v, saved %+v, want %+v", turn.Move.Parsed, saved.Parsed, c.parsed)
			}
			if !reflect.DeepEqual(turn.Move.Replies, c.replies) || !reflect.DeepEqual(savedReplies, c.replies) {
				t.Errorf("replies: row %q, saved %q, want %q", turn.Move.Replies, savedReplies, c.replies)
			}
			if turn.Move.Status != c.status || saved.Status != c.status || turn.Move.Action != c.applied || saved.Applied.Type != c.applied {
				t.Errorf("row %s %s, saved %s %s, want %s %s", turn.Move.Status, turn.Move.Action, saved.Status, saved.Applied.Type, c.status, c.applied)
			}
		})
	}
}
