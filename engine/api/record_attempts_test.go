package api

import (
	"encoding/json"
	"errors"
	"strings"
	"testing"
	"time"

	"github.com/rizzwareengineer/no-LLMit/engine/client"
	"github.com/rizzwareengineer/no-LLMit/engine/history"
)

func ptr[T any](v T) *T { return &v }

func attempt(n int, raw, problemCode, problem string, parsed *history.AttemptMove) client.Attempt {
	a := client.Attempt{Raw: ptr(raw), Reasoning: ptr("thinking " + raw)}
	a.Attempt, a.Parsed = n, parsed
	a.Model, a.GenerationID, a.LatencyMs, a.TokensIn = ptr("vendor/m"), ptr("gen-"+raw), ptr(900), ptr(400)
	if parsed != nil {
		a.StatedAction = ptr(parsed.Action)
	}
	if problemCode != "" {
		a.ProblemCode, a.Problem = ptr(problemCode), ptr(problem)
	}
	return a
}

func withAttempts(r client.LLMDecisionResponse, attempts ...client.Attempt) client.LLMDecisionResponse {
	r.Attempts, r.ModelRequested, r.LatencyMs = attempts, "vendor/m-requested", 1234
	return r
}

func retriedCall() client.LLMDecisionResponse {
	return withAttempts(reply("CALL", 0),
		attempt(1, "ACTION: check", "check_facing_bet", "there is 10 to call, so check is not legal", &history.AttemptMove{Action: "CHECK", Amount: ptr(0)}),
		askedAgain("Your reply was invalid: there is 10 to call",
			attempt(2, "ACTION: call", "", "", &history.AttemptMove{Action: "CALL", Amount: ptr(0), Reason: "because"})))
}

func TestTheRecordHoldsEachAttemptAndThePromptRowsHoldTheTexts(t *testing.T) {
	first := withAttempts(reply("RAISE", 30), attempt(1, "ACTION: RAISE", "", "", &history.AttemptMove{Action: "RAISE", Amount: ptr(30), Reason: "because"}))
	record, prompts := playTable(t, abc, nil, nil, nil, []client.LLMDecisionResponse{first, retriedCall(), reply("FOLD", 0), reply("FOLD", 0)})

	if record.Schema != history.Schema {
		t.Errorf("schema %d", record.Schema)
	}
	a := record.Actions[1]
	if a.Status != "ok" || a.Parsed == nil || a.Parsed.Action != "CALL" || a.LatencyMs == nil || *a.LatencyMs != 1234 {
		t.Errorf("retried call: %+v", a)
	}
	if a.DecidedAt == nil || a.DecidedAt.Location() != time.UTC || time.Since(*a.DecidedAt) > time.Minute {
		t.Errorf("decided_at %v", a.DecidedAt)
	}
	if a.ModelRequested == nil || *a.ModelRequested != "vendor/m-requested" || a.Error != nil || a.FallbackReason != nil {
		t.Errorf("model_requested %v error %v fallback %v", a.ModelRequested, a.Error, a.FallbackReason)
	}
	if len(a.Attempts) != 2 || *a.Attempts[0].ProblemCode != "check_facing_bet" || a.Attempts[1].ProblemCode != nil || *a.Attempts[1].LatencyMs != 900 {
		t.Errorf("attempts %+v", a.Attempts)
	}
	doc, _ := json.Marshal(record)
	if strings.Contains(string(doc), `"raw"`) || strings.Contains(string(doc), `"reasoning"`) || strings.Contains(string(doc), "thinking") {
		t.Errorf("the hand record holds a reply or reasoning text: %s", doc)
	}
	p := prompts[1]
	if p.RawReply != "ACTION: call" || p.RetryPrompt == "" || len(p.Attempts) != 2 {
		t.Fatalf("prompt row %+v", p)
	}
	if *p.Attempts[0].Raw != "ACTION: check" || p.Attempts[0].RetryPrompt != nil || *p.Attempts[1].RetryPrompt != p.RetryPrompt || *p.Attempts[1].Reasoning != "thinking ACTION: call" {
		t.Errorf("prompt attempts %+v %+v", p.Attempts[0], p.Attempts[1])
	}
	for _, s := range record.Seats {
		if s.Seat == a.Seat && (s.ModelRequested == nil || *s.ModelRequested != "vendor/m-requested") {
			t.Errorf("seat %+v", s)
		}
	}
}

func TestASeatKeepsTheLastModelThatAnsweredWhenALaterTurnNamesNone(t *testing.T) {
	gs := threeHanded(t)
	rec := newHandRecorder(gs, "tbl_test", "", nil)
	for _, model := range []*string{ptr("first"), ptr("second"), nil} {
		rec.beginDecision(gs, buildLLMValidActions(gs))
		turn := decideLLMTurn(gs, func() (*client.LLMDecisionResponse, error) {
			answer := withAttempts(reply("CALL", 0), attempt(1, "ACTION: call", "", "", nil))
			answer.Attempts[0].Model = model
			return &answer, nil
		})
		rec.endDecision(turn)
	}
	if got := rec.record.Seats[gs.CurrentPlayerIdx].Model; got != "second" {
		t.Errorf("the seat names %q, want the last model that answered", got)
	}
	if got := rec.record.Actions[2].Model; got != "" {
		t.Errorf("the turn without a model names %q", got)
	}
}

func TestAMoveTheServiceAcceptedAndTheEngineRefusedIsEngineRejected(t *testing.T) {
	record, _ := playTable(t, abc, nil, nil, nil, []client.LLMDecisionResponse{reply("CHECK", 0), reply("FOLD", 0)})
	a := record.Actions[0]
	if a.Status != "engine_rejected" || a.Applied.Type != "FOLD" || a.Parsed == nil || a.Parsed.Action != "CHECK" {
		t.Fatalf("%+v", a)
	}
	if a.FallbackReason == nil || *a.FallbackReason != "the engine rejected CHECK 0: cannot check, must call 10" {
		t.Errorf("fallback_reason %v", a.FallbackReason)
	}
}

func TestNothingParsedIsANullParsedAndTheFallbackSaysWhy(t *testing.T) {
	miss := withAttempts(client.LLMDecisionResponse{Status: "unparseable"},
		attempt(1, "hmm", "no_action", "no ACTION line was found", nil),
		attempt(2, "still hmm", "no_action", "no ACTION line was found", nil))
	record, prompts := playTable(t, abc, nil, nil, nil, []client.LLMDecisionResponse{miss, reply("FOLD", 0)})
	a := record.Actions[0]
	if a.Parsed != nil || a.Status != "unparseable" || a.Applied.Type != "FOLD" {
		t.Fatalf("%+v", a)
	}
	if a.FallbackReason == nil || *a.FallbackReason != "the LLM service returned status unparseable: no ACTION line was found" {
		t.Errorf("fallback_reason %v", a.FallbackReason)
	}
	doc, _ := json.Marshal(a)
	if !strings.Contains(string(doc), `"parsed":null`) {
		t.Errorf("%s", doc)
	}
	if prompts[0].RawReply != "still hmm" {
		t.Errorf("raw_reply %q, want the final reply only", prompts[0].RawReply)
	}
}

func TestAServiceErrorKeepsTheRenderedPromptAndHasNoLatency(t *testing.T) {
	gs := threeHanded(t)
	rec := newHandRecorder(gs, "tbl_test", "", nil)
	rec.beginDecision(gs, buildLLMValidActions(gs))
	turn := decideLLMTurn(gs, func() (*client.LLMDecisionResponse, error) { return nil, errors.New("connection refused") })
	turn.prompt = "Blinds 5/10 ..."
	*gs = *turn.next
	rec.endDecision(turn)
	a := rec.record.Actions[0]
	if a.Status != "service_error" || a.Parsed != nil || a.LatencyMs != nil || a.Error == nil || *a.Error != "connection refused" {
		t.Errorf("%+v", a)
	}
	if a.FallbackReason == nil || *a.FallbackReason != "the LLM service failed: connection refused" || a.DecidedAt == nil {
		t.Errorf("fallback %v decided %v", a.FallbackReason, a.DecidedAt)
	}
	if p := rec.prompts[0]; p.Prompt != "Blinds 5/10 ..." || p.RawReply != "" || p.Attempts == nil {
		t.Errorf("prompt row %+v", p)
	}
	doc, _ := json.Marshal(a)
	for _, want := range []string{`"latency_ms":null`, `"attempts":[]`, `"model_requested":null`} {
		if !strings.Contains(string(doc), want) {
			t.Errorf("%s lacks %s", doc, want)
		}
	}
}
