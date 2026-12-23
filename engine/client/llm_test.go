package client

import (
	"encoding/json"
	"io"
	"maps"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/rizzwareengineer/no-LLMit/engine/game"
)

func TestGetSeated(t *testing.T) {
	budget := ``
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/models" || r.URL.Query().Get("session") != "3" {
			t.Errorf("unexpected request %s", r.URL)
		}
		w.Write([]byte(`{"provider":"mock","seated":["A","B"],"models":[]` + budget + `}`))
	}))
	defer srv.Close()
	old := llmServiceURL
	defer func() { llmServiceURL = old }()

	llmServiceURL = srv.URL
	got, b, err := GetSeated(3)
	if err != nil || len(got) != 2 || got[0] != "A" {
		t.Fatalf("GetSeated = %v, %v", got, err)
	}
	if b != DefaultTurnBudget {
		t.Errorf("no turn_budget_s: budget %v, want the default %v", b, DefaultTurnBudget)
	}
	budget = `,"turn_budget_s":60.0`
	if _, b, err := GetSeated(3); err != nil || b != 60*time.Second || decideTimeout(b) != 65*time.Second {
		t.Errorf("turn_budget_s 60: budget %v, decide timeout %v, %v; want 60s and 65s", b, decideTimeout(b), err)
	}

	srv.Close()
	if _, _, err := GetSeated(0); err == nil {
		t.Fatal("expected an error when the service is down")
	}
}

func TestGetLLMDecisionPostsTheStateAndReadsTheMove(t *testing.T) {
	var got DecisionRequest
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/decide" || r.Method != http.MethodPost {
			t.Errorf("unexpected request %s %s", r.Method, r.URL)
		}
		if err := json.NewDecoder(r.Body).Decode(&got); err != nil {
			t.Error(err)
		}
		w.Write([]byte(`{"action":"RAISE","amount":30,"reason":"Open.","raw":"ACTION: RAISE","latency_ms":9,"status":"ok",
			"retried":false,"error":null,"prompt":"Blinds 5/10","retry_prompt":null,"provider":"openrouter","model":"m",
			"tokens_in":100,"tokens_out":10,"cost_usd":0.001,"prompt_version":"abc1234","reasoning_tokens":null,
			"finish_reason":"stop","upstream_provider":"Host"}`))
	}))
	defer srv.Close()
	old := llmServiceURL
	defer func() { llmServiceURL = old }()
	llmServiceURL = srv.URL

	req := DecisionRequest{PlayerName: "Phi-4", SmallBlind: 5, BigBlind: 10, Seat: 2, Position: "UTG", HoleCards: []string{"Ks", "4d"},
		Seats:        []Seat{{Seat: 0, Position: "SB", Stack: 1995}},
		Streets:      []Street{{Street: "preflop", Actions: []StreetAction{{Seat: 0, Action: "post", Amount: 5}}}},
		LegalActions: []game.LLMValidAction{{Type: "FOLD"}, {Type: "CALL", Amount: 10}}}
	d, err := GetLLMDecision(req, DefaultTurnBudget)
	if err != nil {
		t.Fatal(err)
	}
	if got.PlayerName != "Phi-4" || got.Streets[0].Actions[0].Amount != 5 || got.LegalActions[1].Amount != 10 {
		t.Errorf("request sent: %+v", got)
	}
	if d.Action != "RAISE" || d.Amount != 30 || d.Status != "ok" || d.Prompt != "Blinds 5/10" ||
		d.Model != "m" || d.PromptVersion != "abc1234" {
		t.Errorf("decoded: %+v", d)
	}
}

func TestLLMServiceTokenIsSentOnEveryCall(t *testing.T) {
	var calls []string
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		calls = append(calls, r.Method+" "+r.URL.Path+" "+r.Header.Get("Authorization"))
		if r.URL.Path == "/decide" {
			w.Write([]byte(`{"action":"FOLD","status":"ok"}`))
			return
		}
		w.Write([]byte(`{}`))
	}))
	defer srv.Close()
	oldURL, oldToken := llmServiceURL, llmServiceToken
	defer func() { llmServiceURL, llmServiceToken = oldURL, oldToken }()
	llmServiceURL = srv.URL

	llmServiceToken = "s3cret"
	if _, err := GetLLMDecision(DecisionRequest{}, DefaultTurnBudget); err != nil {
		t.Fatal(err)
	}
	if _, err := GetLLMUsage(); err != nil {
		t.Fatal(err)
	}
	if _, err := RenderPrompt(DecisionRequest{}); err != nil {
		t.Fatal(err)
	}
	if _, err := GetPromptInfo(); err != nil {
		t.Fatal(err)
	}
	if _, _, err := GetSeated(0); err != nil {
		t.Fatal(err)
	}
	llmServiceToken = ""
	if _, err := GetLLMUsage(); err != nil {
		t.Fatal(err)
	}
	want := []string{
		"POST /decide Bearer s3cret",
		"GET /usage Bearer s3cret",
		"POST /prompt Bearer s3cret",
		"GET /prompt Bearer s3cret",
		"GET /models Bearer s3cret",
		"GET /usage ",
	}
	if strings.Join(calls, "|") != strings.Join(want, "|") {
		t.Errorf("calls with their Authorization header:\n got %q\nwant %q", calls, want)
	}
}

func TestRenderPromptReadsThePromptAndFailsWhenTheServiceIsDown(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/prompt" || r.Method != http.MethodPost {
			t.Errorf("unexpected request %s %s", r.Method, r.URL)
		}
		w.Write([]byte(`{"prompt_version":"v","prompt":"Blinds 5/10."}`))
	}))
	defer srv.Close()
	old := llmServiceURL
	defer func() { llmServiceURL = old }()
	llmServiceURL = srv.URL

	if prompt, err := RenderPrompt(DecisionRequest{PlayerName: "Phi-4"}); err != nil || prompt != "Blinds 5/10." {
		t.Fatalf("RenderPrompt = %q, %v", prompt, err)
	}
	srv.Close()
	if _, err := RenderPrompt(DecisionRequest{}); err == nil {
		t.Error("expected an error when the service is down")
	}
}

type answer func(*http.Request) (*http.Response, error)

func (a answer) RoundTrip(r *http.Request) (*http.Response, error) { return a(r) }

func TestAnAnswerThatIsNotADecisionIsAnError(t *testing.T) {
	old := http.DefaultTransport
	defer func() { http.DefaultTransport = old }()
	for _, c := range []struct {
		status int
		body   string
	}{{500, `{"action":"FOLD","status":"ok"}`}, {401, `{"detail":"unauthorized"}`}, {200, `<html>`}, {200, ``}} {
		http.DefaultTransport = answer(func(*http.Request) (*http.Response, error) {
			return &http.Response{StatusCode: c.status, Body: io.NopCloser(strings.NewReader(c.body))}, nil
		})
		if d, err := GetLLMDecision(DecisionRequest{}, DefaultTurnBudget); d != nil || err == nil {
			t.Errorf("%d %q: got %+v, %v; want no decision and an error", c.status, c.body, d, err)
		}
	}
}

func TestADecisionGetsTheTurnsTimeAndTheOtherCallsFiveSeconds(t *testing.T) {
	old := http.DefaultTransport
	defer func() { http.DefaultTransport = old }()
	waits := map[string]time.Duration{}
	http.DefaultTransport = answer(func(r *http.Request) (*http.Response, error) {
		deadline, _ := r.Context().Deadline()
		waits[r.Method+" "+r.URL.Path] = time.Until(deadline).Round(time.Second)
		return &http.Response{StatusCode: 200, Body: io.NopCloser(strings.NewReader(`{}`))}, nil
	})
	GetLLMDecision(DecisionRequest{}, 45*time.Second)
	RenderPrompt(DecisionRequest{})
	GetPromptInfo()
	GetLLMUsage()
	GetSeated(0)
	want := map[string]time.Duration{"POST /decide": 50 * time.Second, "POST /prompt": 5 * time.Second,
		"GET /prompt": 5 * time.Second, "GET /usage": 5 * time.Second, "GET /models": 5 * time.Second}
	if !maps.Equal(waits, want) {
		t.Errorf("the calls wait %v, want %v", waits, want)
	}
}
