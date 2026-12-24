package api

import (
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/rizzwareengineer/no-LLMit/engine/client"
	"github.com/rizzwareengineer/no-LLMit/engine/history"
)

type playedTurn struct {
	saved  history.ActionRecord
	seat   string
	prompt history.HandPrompt
	row    TurnPayload
	calls  int
}

func turnOnService(t *testing.T, status int, decision string) playedTurn {
	t.Helper()
	service := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(status)
		w.Write([]byte(decision))
	}))
	defer service.Close()
	tbl := testTable(t)
	tbl.floor.models = client.Client{URL: service.URL}
	tbl.floor.pace = 1e-6
	tbl.gs = threeHanded(t)
	tbl.recorder = newHandRecorder(tbl.gs, tbl.id, "", 0, "", nil)
	seat := tbl.gs.CurrentPlayerIdx
	tbl.playTurn(tbl.waitForBudget())

	action, row := tbl.recorder.record.Actions[0], *shownRow(t, tbl.floor.hub, tbl.cfg.key()).Turn
	if action.Retried != row.Move.Retried {
		t.Errorf("saved retried %v, live %v", action.Retried, row.Move.Retried)
	}
	action.DecidedAt, row.StartedAt, row.Move.At = nil, 0, 0
	played := playedTurn{saved: action, prompt: tbl.recorder.prompts[0], row: row, calls: tbl.floor.calls}
	for _, s := range tbl.recorder.record.Seats {
		if s.Seat == seat {
			played.seat = s.Model
		}
	}
	return played
}

func TestTheServiceReplyGivesTheTurn(t *testing.T) {
	const (
		check    = `"raw":"ACTION: check","reasoning":"r1","parsed":{"action":"CHECK","amount":0,"reason":""},"stated_action":"CHECK","problem_code":"check_facing_bet","problem":"there is 10 to call","model":"vendor/m-1","latency_ms":7,"timed_out":false,"error":null`
		call     = `"raw":"ACTION: call","reasoning":null,"parsed":{"action":"CALL","amount":0,"reason":"Cheap."},"stated_action":"CALL","problem_code":null,"problem":null,"model":"vendor/m-2","latency_ms":8,"timed_out":false,"error":null`
		silence  = `"raw":null,"reasoning":null,"parsed":null,"problem_code":"timeout","problem":"no reply","model":null,"latency_ms":9,"timed_out":true,"error":"no reply"`
		question = "Your reply was invalid: there is 10 to call"
		around   = `"latency_ms":20,"prompt":"Blinds 5/10","prompt_version":"abc1234","provider":"openrouter","model_requested":"vendor/m"`
	)
	for _, c := range []struct {
		name, decided   string
		first, second   string
		model, rawReply string
		retried         bool
		calls           int
	}{
		{"a first try that is played", `"action":"CALL","amount":0,"reason":"Cheap.","status":"ok","error":null`,
			call, "", "vendor/m-2", "ACTION: call", false, 1},
		{"a second try that is played", `"action":"CALL","amount":0,"reason":"Cheap.","status":"ok","error":null`,
			check, call, "vendor/m-2", "ACTION: call", true, 2},
		{"a second try with no reply keeps the model of the first", `"action":"CHECK","amount":0,"reason":"","status":"illegal","error":"no reply"`,
			check, silence, "vendor/m-1", "", true, 2},
		{"a first try with no reply", `"action":null,"amount":null,"reason":"","status":"timeout","error":"no reply"`,
			silence, "", "", "", false, 1},
	} {
		t.Run(c.name, func(t *testing.T) {
			sent := `{"attempt":1,"retry_prompt":null,` + c.first + `}`
			if c.second != "" {
				sent += `,{"attempt":2,"retry_prompt":"` + question + `",` + c.second + `}`
			}
			got := turnOnService(t, http.StatusOK, `{`+c.decided+`,`+around+`,"attempts":[`+sent+`]}`)
			if got.saved.Model != c.model || got.seat != c.model || got.saved.Retried != c.retried || got.calls != c.calls {
				t.Errorf("action model %q, seat model %q, retried %v, %d calls; want %q, %v, %d", got.saved.Model, got.seat, got.saved.Retried, got.calls, c.model, c.retried, c.calls)
			}
			asked, attempts := "", got.prompt.Attempts
			if c.retried {
				asked = question
			}
			if got.prompt.RetryPrompt != asked || got.prompt.RawReply != c.rawReply || attempts[0].RetryPrompt != nil {
				t.Errorf("prompt row %+v, want retry_prompt %q and raw_reply %q", got.prompt, asked, c.rawReply)
			}
			if c.retried && (len(attempts) != 2 || attempts[1].RetryPrompt == nil || *attempts[1].RetryPrompt != question) {
				t.Errorf("attempts %+v, want the second to hold its question", attempts)
			}
		})
	}
}

func TestAFailedServiceCallHasNoAttemptIsNotRetriedAndNamesNoModel(t *testing.T) {
	got := turnOnService(t, http.StatusBadGateway, ``)
	if got.row.Move.Status != "service_error" || got.prompt.Attempts == nil || len(got.prompt.Attempts) != 0 || got.saved.Retried || got.saved.Model != "" || got.seat != "" || got.calls != 2 {
		t.Errorf("%+v", got)
	}
}
