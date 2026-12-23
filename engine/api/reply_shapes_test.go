package api

import (
	"io"
	"net/http"
	"reflect"
	"strings"
	"testing"

	"github.com/rizzwareengineer/no-LLMit/engine/history"
)

type serviceStub struct {
	status int
	body   string
}

func (s serviceStub) RoundTrip(r *http.Request) (*http.Response, error) {
	return &http.Response{StatusCode: s.status, Header: http.Header{}, Body: io.NopCloser(strings.NewReader(s.body)), Request: r}, nil
}

type playedTurn struct {
	saved  history.ActionRecord
	seat   string
	prompt HandPrompt
	row    TurnPayload
	calls  int
}

func turnOnService(t *testing.T, status int, decision string) playedTurn {
	t.Helper()
	defer func(old http.RoundTripper) { http.DefaultTransport = old }(http.DefaultTransport)
	http.DefaultTransport = serviceStub{status, decision}
	tbl := testTable(t)
	tbl.pace = 1e-6
	tbl.gs = threeHanded(t)
	tbl.recorder = newHandRecorder(tbl.gs, tbl.id, "", nil)
	seat := tbl.gs.CurrentPlayerIdx
	tbl.playTurn(tbl.waitForBudget())

	action, row := tbl.recorder.record.Actions[0], *shownRow(t, tbl.hub, tbl.cfg.key()).Turn
	if action.Retried != row.Move.Retried {
		t.Errorf("saved retried %v, live %v", action.Retried, row.Move.Retried)
	}
	action.DecidedAt, row.StartedAt, row.Move.At = nil, 0, 0
	played := playedTurn{saved: action, prompt: tbl.recorder.prompts[0], row: row, calls: tbl.calls}
	for _, s := range tbl.recorder.record.Seats {
		if s.Seat == seat {
			played.seat = s.Model
		}
	}
	return played
}

func TestBothShapesOfTheServiceReplyGiveTheSameTurn(t *testing.T) {
	const (
		check    = `"raw":"ACTION: check","reasoning":"r1","parsed":{"action":"CHECK","amount":0,"reason":""},"stated_action":"CHECK","problem_code":"check_facing_bet","problem":"there is 10 to call","model":"vendor/m-1","latency_ms":7,"timed_out":false,"error":null`
		call     = `"raw":"ACTION: call","reasoning":null,"parsed":{"action":"CALL","amount":0,"reason":"Cheap."},"stated_action":"CALL","problem_code":null,"problem":null,"model":"vendor/m-2","latency_ms":8,"timed_out":false,"error":null`
		silence  = `"raw":null,"reasoning":null,"parsed":null,"problem_code":"timeout","problem":"no reply","model":null,"latency_ms":9,"timed_out":true,"error":"no reply"`
		question = "Your reply was invalid: there is 10 to call"
		around   = `"latency_ms":20,"prompt":"Blinds 5/10","prompt_version":"abc1234","provider":"openrouter","model_requested":"vendor/m"`
	)
	for _, c := range []struct {
		name, decided, oldOnly string
		first, second          string
		model, rawReply        string
		retried                bool
		calls                  int
	}{
		{"a first try that is played", `"action":"CALL","amount":0,"reason":"Cheap.","status":"ok","error":null`,
			`"raw":"ACTION: call","retried":false,"retry_prompt":null,"model":"vendor/m-2"`,
			call, "", "vendor/m-2", "ACTION: call", false, 1},
		{"a second try that is played", `"action":"CALL","amount":0,"reason":"Cheap.","status":"ok","error":null`,
			`"raw":"ACTION: check\n\n--- retry ---\nACTION: call","retried":true,"retry_prompt":"` + question + `","model":"vendor/m-2"`,
			check, call, "vendor/m-2", "ACTION: call", true, 2},
		{"a second try with no reply keeps the model of the first", `"action":"CHECK","amount":0,"reason":"","status":"illegal","error":"no reply"`,
			`"raw":"ACTION: check","retried":true,"retry_prompt":"` + question + `","model":"vendor/m-1"`,
			check, silence, "vendor/m-1", "", true, 2},
		{"a first try with no reply", `"action":null,"amount":null,"reason":"","status":"timeout","error":"no reply"`,
			`"raw":"","retried":false,"retry_prompt":null,"model":null`,
			silence, "", "", "", false, 1},
	} {
		t.Run(c.name, func(t *testing.T) {
			oldAttempts, newAttempts := `{"attempt":1,`+c.first+`}`, `{"attempt":1,"retry_prompt":null,`+c.first+`}`
			if c.second != "" {
				oldAttempts += `,{"attempt":2,` + c.second + `}`
				newAttempts += `,{"attempt":2,"retry_prompt":"` + question + `",` + c.second + `}`
			}
			before := turnOnService(t, http.StatusOK, `{`+c.decided+`,`+around+`,`+c.oldOnly+`,"attempts":[`+oldAttempts+`]}`)
			after := turnOnService(t, http.StatusOK, `{`+c.decided+`,`+around+`,"attempts":[`+newAttempts+`]}`)
			if !reflect.DeepEqual(before, after) {
				t.Errorf("old shape: %+v\nnew shape: %+v", before, after)
			}
			for shape, got := range map[string]playedTurn{"old": before, "new": after} {
				if got.saved.Model != c.model || got.seat != c.model || got.saved.Retried != c.retried || got.calls != c.calls {
					t.Errorf("%s shape: action model %q, seat model %q, retried %v, %d calls; want %q, %v, %d", shape, got.saved.Model, got.seat, got.saved.Retried, got.calls, c.model, c.retried, c.calls)
				}
				asked, attempts := "", got.prompt.Attempts
				if c.retried {
					asked = question
				}
				if got.prompt.RetryPrompt != asked || got.prompt.RawReply != c.rawReply || attempts[0].RetryPrompt != nil {
					t.Errorf("%s shape: prompt row %+v, want retry_prompt %q and raw_reply %q", shape, got.prompt, asked, c.rawReply)
				}
				if c.retried && (len(attempts) != 2 || attempts[1].RetryPrompt == nil || *attempts[1].RetryPrompt != question) {
					t.Errorf("%s shape: attempts %+v, want the second to hold its question", shape, attempts)
				}
			}
		})
	}
}

func TestAFailedServiceCallHasNoAttemptIsNotRetriedAndNamesNoModel(t *testing.T) {
	got := turnOnService(t, http.StatusBadGateway, ``)
	if got.row.Move.Status != "service_error" || got.prompt.Attempts == nil || len(got.prompt.Attempts) != 0 || got.saved.Retried || got.saved.Model != "" || got.seat != "" || got.calls != 1 {
		t.Errorf("%+v", got)
	}
}
