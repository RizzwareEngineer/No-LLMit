package client

import (
	"encoding/json"
	"io"
	"maps"
	"net/http"
	"net/http/httptest"
	"reflect"
	"strings"
	"testing"
	"time"

	"github.com/rizzwareengineer/no-LLMit/engine/game"
)

const turnBudget = 45 * time.Second

func TestTheLineupComesWithTheTurnsTimeAndRequests(t *testing.T) {
	rules := `,"turn_budget_s":60.0,"requests_per_turn":3`
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/models" || r.URL.RawQuery != "" {
			t.Errorf("unexpected request %s", r.URL)
		}
		w.Write([]byte(`{"provider":"mock","seated":["A","B"],"models":[]` + rules + `}`))
	}))
	defer srv.Close()

	c := Client{URL: srv.URL}
	want := Lineup{Seated: []string{"A", "B"}, TurnBudget: 60 * time.Second, RequestsPerTurn: 3}
	if got, err := c.Lineup(); err != nil || !reflect.DeepEqual(got, want) || decideTimeout(got.TurnBudget) != 65*time.Second {
		t.Errorf("%+v, decide timeout %v, %v; want %+v and 65s", got, decideTimeout(got.TurnBudget), err, want)
	}
	rules = `,"turn_budget_s":60.0,"calls_per_turn":2,"requests_per_turn":3`
	if got, err := c.Lineup(); err != nil || !reflect.DeepEqual(got, want) {
		t.Errorf("a service that also names calls_per_turn: %+v, %v; want %+v", got, err, want)
	}
	for _, bad := range []struct{ rules, missing string }{
		{``, "turn_budget_s"},
		{`,"requests_per_turn":2`, "turn_budget_s"},
		{`,"turn_budget_s":null,"requests_per_turn":2`, "turn_budget_s"},
		{`,"turn_budget_s":0,"requests_per_turn":2`, "turn_budget_s"},
		{`,"turn_budget_s":-45,"requests_per_turn":2`, "turn_budget_s"},
		{`,"turn_budget_s":45`, "requests_per_turn"},
		{`,"turn_budget_s":45,"calls_per_turn":2`, "requests_per_turn"},
		{`,"turn_budget_s":45,"requests_per_turn":null`, "requests_per_turn"},
		{`,"turn_budget_s":45,"requests_per_turn":0`, "requests_per_turn"},
		{`,"turn_budget_s":45,"requests_per_turn":-1`, "requests_per_turn"},
		{`,"turn_budget_s":45,"requests_per_turn":1.5`, "requests_per_turn"},
	} {
		rules = bad.rules
		if got, err := c.Lineup(); err == nil || !strings.Contains(err.Error(), bad.missing) || got.Seated != nil {
			t.Errorf("a service that sends %q: %+v, %v; want nobody seated and an error that names %s", bad.rules, got, err, bad.missing)
		}
	}

	srv.Close()
	if _, err := c.Lineup(); err == nil {
		t.Fatal("expected an error when the service is down")
	}
}

func TestGetLLMDecisionPostsTheStateAndReadsTheMove(t *testing.T) {
	var got DecisionRequest
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/decide" || r.Method != http.MethodPost {
			t.Errorf("unexpected request %s %s", r.Method, r.URL)
		}
		if kind := r.Header.Get("Content-Type"); kind != "application/json" {
			t.Errorf("Content-Type %q, which the service refuses", kind)
		}
		if err := json.NewDecoder(r.Body).Decode(&got); err != nil {
			t.Error(err)
		}
		w.Write([]byte(`{"action":"RAISE","amount":30,"reason":"Open.","latency_ms":9,"status":"ok",
			"error":null,"prompt":"Blinds 5/10","provider":"openrouter","prompt_version":"abc1234",
			"attempts":[{"attempt":1,"raw":"ACTION: RAISE","model":"m"}]}`))
	}))
	defer srv.Close()
	c := Client{URL: srv.URL}

	req := DecisionRequest{PlayerName: "Phi-4", SmallBlind: 5, BigBlind: 10, Seat: 2, Position: "UTG", HoleCards: []string{"Ks", "4d"},
		Seats:        []Seat{{Seat: 0, Position: "SB", Stack: 1995}},
		Streets:      []Street{{Street: "preflop", Actions: []StreetAction{{Seat: 0, Action: "post", Amount: 5}}}},
		LegalActions: []game.LegalAction{{Type: "FOLD"}, {Type: "CALL", Amount: 10}}}
	d, err := c.Decide(req, turnBudget)
	if err != nil {
		t.Fatal(err)
	}
	if got.PlayerName != "Phi-4" || got.Streets[0].Actions[0].Amount != 5 || got.LegalActions[1].Amount != 10 {
		t.Errorf("request sent: %+v", got)
	}
	if d.Action != "RAISE" || d.Amount != 30 || d.Status != "ok" || d.Prompt != "Blinds 5/10" ||
		*d.Attempts[0].Model != "m" || d.PromptVersion != "abc1234" {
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
		w.Write([]byte(`{"turn_budget_s":45,"requests_per_turn":2}`))
	}))
	defer srv.Close()

	c := Client{URL: srv.URL, Token: "s3cret"}
	if _, err := c.Decide(DecisionRequest{}, turnBudget); err != nil {
		t.Fatal(err)
	}
	if _, err := c.Usage(); err != nil {
		t.Fatal(err)
	}
	if _, err := c.RenderPrompt(DecisionRequest{}); err != nil {
		t.Fatal(err)
	}
	if _, err := c.Lineup(); err != nil {
		t.Fatal(err)
	}
	if _, err := (Client{URL: srv.URL}).Usage(); err != nil {
		t.Fatal(err)
	}
	want := []string{
		"POST /decide Bearer s3cret",
		"GET /usage Bearer s3cret",
		"POST /prompt Bearer s3cret",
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
	c := Client{URL: srv.URL}

	if prompt, err := c.RenderPrompt(DecisionRequest{PlayerName: "Phi-4"}); err != nil || prompt != "Blinds 5/10." {
		t.Fatalf("RenderPrompt = %q, %v", prompt, err)
	}
	srv.Close()
	if _, err := c.RenderPrompt(DecisionRequest{}); err == nil {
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
		if d, err := (Client{URL: "http://localhost:5001"}).Decide(DecisionRequest{}, turnBudget); d != nil || err == nil {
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
	c := Client{URL: "http://localhost:5001"}
	c.Decide(DecisionRequest{}, 45*time.Second)
	c.RenderPrompt(DecisionRequest{})
	c.Usage()
	c.Lineup()
	want := map[string]time.Duration{"POST /decide": 50 * time.Second, "POST /prompt": 5 * time.Second,
		"GET /usage": 5 * time.Second, "GET /models": 5 * time.Second}
	if !maps.Equal(waits, want) {
		t.Errorf("the calls wait %v, want %v", waits, want)
	}
}
