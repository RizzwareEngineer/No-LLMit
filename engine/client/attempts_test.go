package client

import (
	"net/http"
	"net/http/httptest"
	"testing"
)

func serve(t *testing.T, path, body string) {
	t.Helper()
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == path {
			w.Write([]byte(body))
		}
	}))
	old := llmServiceURL
	llmServiceURL = srv.URL
	t.Cleanup(func() { llmServiceURL = old; srv.Close() })
}

func TestADecisionWithNoParsedMoveAndItsAttemptsDecode(t *testing.T) {
	serve(t, "/decide", `{"action":null,"amount":null,"reason":"","latency_ms":10,"status":"unparseable","model_requested":"microsoft/phi-4",
		"attempts":[{"attempt":1,"raw":"hmm","reasoning":"r","parsed":null,"stated_action":null,"problem_code":"no_action","problem":"no ACTION line was found",
		"latency_ms":null,"provider_retries":1,"timed_out":false,"error":null,"cached_tokens":5},
		{"attempt":2,"retry_prompt":"No ACTION line was found.","raw":"ACTION: raise","reasoning":null,"parsed":{"action":"RAISE","amount":null,"reason":""},"stated_action":"RAISE","problem_code":"no_size"}]}`)
	d, err := GetLLMDecision(DecisionRequest{}, DefaultTurnBudget)
	if err != nil {
		t.Fatal(err)
	}
	if d.Action != "" || d.Amount != 0 || d.ModelRequested != "microsoft/phi-4" || len(d.Attempts) != 2 {
		t.Fatalf("%+v", d)
	}
	a, b := d.Attempts[0], d.Attempts[1]
	if *a.Raw != "hmm" || *a.Reasoning != "r" || a.Parsed != nil || *a.ProblemCode != "no_action" || a.LatencyMs != nil || a.ProviderRetries != 1 || *a.CachedTokens != 5 {
		t.Errorf("attempt 1 %+v", a)
	}
	if b.Attempt != 2 || a.RetryPrompt != "" || b.RetryPrompt != "No ACTION line was found." || b.Reasoning != nil || b.Parsed.Action != "RAISE" || b.Parsed.Amount != nil || *b.StatedAction != "RAISE" {
		t.Errorf("attempt 2 %+v", b)
	}
}

func TestADecisionBringsTheSystemPromptAndTheSettingsAsTheyCame(t *testing.T) {
	serve(t, "/decide", `{"action":"FOLD","status":"ok","prompt_version":"abc1234","system_prompt":"You are","provider":"openrouter","settings":{"temperature":0.7,"max_tokens":1536}}`)
	d, err := GetLLMDecision(DecisionRequest{}, DefaultTurnBudget)
	if err != nil || d.PromptVersion != "abc1234" || d.SystemPrompt != "You are" || d.Provider != "openrouter" || string(d.Settings) != `{"temperature":0.7,"max_tokens":1536}` {
		t.Errorf("%+v %v", d, err)
	}
}
