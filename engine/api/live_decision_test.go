package api

import (
	"encoding/json"
	"errors"
	"reflect"
	"testing"
	"time"

	"github.com/rizzwareengineer/no-LLMit/engine/client"
	"github.com/rizzwareengineer/no-LLMit/engine/game"
	"github.com/rizzwareengineer/no-LLMit/engine/history"
)

func TestTheRowHoldsWhatTheLastReplySaidAndTheSavedHandTheLastAnswer(t *testing.T) {
	defer func(old func(client.DecisionRequest, time.Duration) (*client.LLMDecisionResponse, error)) {
		askLLM = old
	}(askLLM)
	noText := func(n int) client.Attempt {
		a := client.Attempt{}
		a.Attempt, a.TimedOut = n, true
		a.ProblemCode, a.Problem, a.Error = ptr("timeout"), ptr("no reply"), ptr("no reply")
		return a
	}
	unread := func(n int, raw string) client.Attempt {
		return attempt(n, raw, "no_action", "no ACTION line was found", nil)
	}
	errored := func(n int, raw string) client.Attempt {
		a := attempt(n, raw, "api_error", "the provider ended the reply with an error", nil)
		a.FinishReason, a.Error = ptr("error"), a.Problem
		return a
	}
	read := func(action string, amount *int) *history.AttemptMove {
		return &history.AttemptMove{Action: action, Amount: amount, Reason: "because"}
	}
	played := func(n int, raw, action string, amount int) client.Attempt {
		return attempt(n, raw, "", "", read(action, ptr(amount)))
	}
	illegalCheck := func(n int, raw string) client.Attempt {
		return attempt(n, raw, "check_facing_bet", "there is 195 to call, so check is not legal", read("CHECK", ptr(0)))
	}
	unsizedRaise := func(n int, raw string) client.Attempt {
		return attempt(n, raw, "no_size", "a bet or raise needs its size on the AMOUNT line", read("RAISE", nil))
	}
	parsed := func(action string, amount int) *history.ParsedAction {
		return &history.ParsedAction{Action: action, Amount: amount, Reason: "because"}
	}
	illegal := func(action string) client.LLMDecisionResponse {
		r := reply(action, 0)
		r.Status = history.StatusIllegal
		return r
	}
	legal := []game.LLMValidAction{{Type: "FOLD"}, {Type: "CALL", Amount: 195}, {Type: "ALL-IN", Amount: 200}}

	for _, c := range []struct {
		name    string
		reply   client.LLMDecisionResponse
		err     error
		shown   *history.ParsedAction
		saved   *history.ParsedAction
		replies []string
		status  string
		applied string
	}{
		{"a move that was played, a call for the whole stack", withAttempts(reply("CALL", 0), played(1, "**ACTION:** call 195", "CALL", 0)), nil,
			parsed("CALL", 0), parsed("CALL", 0), []string{"**ACTION:** call 195"}, "ok", "ALL_IN"},
		{"an unreadable reply with a second try", withAttempts(reply("FOLD", 0), unread(1, "hmm"), played(2, "ACTION: fold", "FOLD", 0)), nil,
			parsed("FOLD", 0), parsed("FOLD", 0), []string{"hmm", "ACTION: fold"}, "ok", "FOLD"},
		{"an unreadable reply after an illegal one", withAttempts(client.LLMDecisionResponse{Status: history.StatusUnparseable}, illegalCheck(1, "ACTION: check"), unread(2, "hmm")), nil,
			nil, nil, []string{"ACTION: check", "hmm"}, "unparseable", "FOLD"},
		{"an illegal reply", withAttempts(illegal("CHECK"), illegalCheck(1, "ACTION: check"), illegalCheck(2, "action: Check")), nil,
			parsed("CHECK", 0), parsed("CHECK", 0), []string{"ACTION: check", "action: Check"}, "illegal", "FOLD"},
		{"a time-out on the second try", withAttempts(illegal("CHECK"), illegalCheck(1, "ACTION: check"), noText(2)), nil,
			nil, parsed("CHECK", 0), []string{"ACTION: check"}, "illegal", "FOLD"},
		{"a provider error in the text of the second try", withAttempts(illegal("CHECK"), illegalCheck(1, "ACTION: check"), errored(2, "ACTION: fo")), nil,
			nil, parsed("CHECK", 0), []string{"ACTION: check", "ACTION: fo"}, "illegal", "FOLD"},
		{"a raise without a size", withAttempts(illegal("RAISE"), unsizedRaise(1, "ACTION: raise"), unsizedRaise(2, "action: Raise")), nil,
			parsed("RAISE", 0), parsed("RAISE", 0), []string{"ACTION: raise", "action: Raise"}, "illegal", "FOLD"},
		{"a time-out on the first try", withAttempts(client.LLMDecisionResponse{Status: history.StatusTimeout}, noText(1)), nil,
			nil, nil, nil, "timeout", "FOLD"},
		{"a reply that is empty text", withAttempts(reply("FOLD", 0), unread(1, ""), played(2, "ACTION: fold", "FOLD", 0)), nil,
			parsed("FOLD", 0), parsed("FOLD", 0), []string{"", "ACTION: fold"}, "ok", "FOLD"},
		{"a refusal by the engine", withAttempts(reply("RAISE", 400), played(1, "ACTION: raise to 400", "RAISE", 400)), nil,
			parsed("RAISE", 400), parsed("RAISE", 400), []string{"ACTION: raise to 400"}, "engine_rejected", "FOLD"},
		{"a service that did not answer", client.LLMDecisionResponse{}, errors.New("connection refused"),
			nil, nil, nil, "service_error", "FOLD"},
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
			if !reflect.DeepEqual(turn.Move.Parsed, c.shown) || !reflect.DeepEqual(saved.Parsed, c.saved) {
				t.Errorf("parsed move: row %+v, saved %+v, want %+v and %+v", turn.Move.Parsed, saved.Parsed, c.shown, c.saved)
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

func TestTheLiveTurnCarriesTheAmountToCallOfTheRequest(t *testing.T) {
	defer func(old func(client.DecisionRequest, time.Duration) (*client.LLMDecisionResponse, error)) {
		askLLM = old
	}(askLLM)
	for _, c := range []struct {
		name   string
		stacks []int
		moves  []game.Action
		want   int
	}{
		{"a bet larger than the stack", []int{1000, 200, 1000}, []game.Action{{Type: game.ActionRaise, Amount: 400}}, 395},
		{"a bet the stack covers", []int{1000, 200, 1000}, []game.Action{{Type: game.ActionRaise, Amount: 100}}, 95},
		{"nothing to call", []int{1000, 200, 1000}, []game.Action{{Type: game.ActionCall}, {Type: game.ActionCall, PlayerIdx: 1}}, 0},
	} {
		t.Run(c.name, func(t *testing.T) {
			tbl := testTable(t)
			tbl.pace = 1e-6
			tbl.gs = dealtWithStacks(t, c.stacks...)
			for _, m := range c.moves {
				if err := tbl.gs.ProcessAction(m); err != nil {
					t.Fatal(err)
				}
			}
			tbl.recorder = newHandRecorder(tbl.gs, tbl.id, "", nil)
			sent := func() any {
				raw, err := json.Marshal(shownRow(t, tbl.hub, tbl.cfg.key()).Turn)
				if err != nil {
					t.Fatal(err)
				}
				var turn map[string]any
				if err := json.Unmarshal(raw, &turn); err != nil {
					t.Fatal(err)
				}
				return turn["toCall"]
			}
			askLLM = func(req client.DecisionRequest, _ time.Duration) (*client.LLMDecisionResponse, error) {
				if got := sent(); req.ToCall != c.want || got != float64(c.want) {
					t.Errorf("while the model thinks: request %d, live turn %v, want %d", req.ToCall, got, c.want)
				}
				r := reply("FOLD", 0)
				return &r, nil
			}
			tbl.playTurn("")
			if got, saved := sent(), tbl.recorder.record.Actions[0].ToCall; got != float64(c.want) || saved != c.want {
				t.Errorf("after the move: live turn %v, saved %d, want %d", got, saved, c.want)
			}
		})
	}
}
