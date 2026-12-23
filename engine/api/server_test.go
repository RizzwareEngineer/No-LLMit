package api

import (
	"bufio"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"log"
	"net"
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/rizzwareengineer/no-LLMit/engine/client"
	"github.com/rizzwareengineer/no-LLMit/engine/history"
)

func TestUsageRequestsDoNotQueueBehindAFetch(t *testing.T) {
	defer func(old func() (json.RawMessage, error)) { getLLMUsage = old }(getLLMUsage)
	release := make(chan struct{})
	getLLMUsage = func() (json.RawMessage, error) {
		<-release
		return json.RawMessage(`"new"`), nil
	}
	s := &Server{usageLLM: json.RawMessage(`"old"`)}
	done := make(chan json.RawMessage)
	go func() { done <- s.llmUsage() }()
	waitFor(t, "the fetch to start", func() bool {
		s.usageMu.Lock()
		defer s.usageMu.Unlock()
		return !s.usageAt.IsZero()
	})

	got := make(chan json.RawMessage)
	go func() { got <- s.llmUsage() }()
	select {
	case b := <-got:
		if string(b) != `"old"` {
			t.Errorf("during the fetch: %s", b)
		}
	case <-time.After(time.Second):
		t.Fatal("a request waited on the fetch")
	}
	close(release)
	if b := <-done; string(b) != `"new"` {
		t.Errorf("the fetching request got %s", b)
	}
	if b := s.llmUsage(); string(b) != `"new"` {
		t.Errorf("after the fetch: %s", b)
	}
}

func TestDevPace(t *testing.T) {
	s := &Server{tables: []*Table{{floor: &floor{}}}}
	s.tables[0].setPace(1)
	do := func(mux *http.ServeMux, method, target string) *httptest.ResponseRecorder {
		w := httptest.NewRecorder()
		mux.ServeHTTP(w, httptest.NewRequest(method, target, nil))
		return w
	}

	off := http.NewServeMux()
	s.devRoutes(off, false)
	if w := do(off, "POST", "/dev/pace?pace=0.5"); w.Code != http.StatusNotFound {
		t.Fatalf("without DEV_CONTROLS: %d", w.Code)
	}
	if s.tables[0].Pace() != 1 {
		t.Fatalf("without DEV_CONTROLS the pace changed to %g", s.tables[0].Pace())
	}

	on := http.NewServeMux()
	s.devRoutes(on, true)
	post := func(origin string) int {
		w, r := httptest.NewRecorder(), httptest.NewRequest("POST", "/dev/pace?pace=0.7", nil)
		r.Header.Set("Origin", origin)
		on.ServeHTTP(w, r)
		return w.Code
	}
	if c := post("https://evil.example"); c != http.StatusForbidden || s.tables[0].Pace() != 1 {
		t.Errorf("POST from another site: %d, pace %g", c, s.tables[0].Pace())
	}
	if c := post("http://localhost:3000"); c != http.StatusOK || s.tables[0].Pace() != 0.7 {
		t.Errorf("POST from the local site: %d, pace %g", c, s.tables[0].Pace())
	}
}

func TestUsageReportsEveryTableBesideTheSharedCount(t *testing.T) {
	defer func(old func() (json.RawMessage, error)) { getLLMUsage = old }(getLLMUsage)
	getLLMUsage = func() (json.RawMessage, error) { return nil, nil }
	tables, _ := testTables(defaultTables[:3]...)
	today := tables[0].now().UTC().Format("2006-01-02")
	tables[1].reserve(today)
	tables[1].settle(today, true)
	tables[2].reserve(today)
	s := &Server{tables: tables}
	rec := httptest.NewRecorder()
	s.handleUsage(rec, httptest.NewRequest(http.MethodGet, "/api/usage", nil))
	var got struct {
		Table  TableUsage            `json:"table"`
		Tables map[string]TableCalls `json:"tables"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &got); err != nil {
		t.Fatal(err)
	}
	want := map[string]TableCalls{
		defaultTables[0].key(): {CallsToday: 0, Off: true},
		defaultTables[1].key(): {CallsToday: 2},
		defaultTables[2].key(): {CallsToday: 1, Off: true},
	}
	if got.Table.CallsToday != 3 || len(got.Tables) != 3 {
		t.Fatalf("shared %d calls over %d tables, want 3 over 3: %s", got.Table.CallsToday, len(got.Tables), rec.Body.String())
	}
	for k, w := range want {
		if got.Tables[k] != w {
			t.Errorf("%s: %+v, want %+v", k, got.Tables[k], w)
		}
	}
}

const startedWithAServedBudget = "API_TEST_STARTED_WITH_A_SERVED_BUDGET"

func TestTheTurnBudgetTheModelServiceNamesReachesEveryDecideCall(t *testing.T) {
	if os.Getenv(startedWithAServedBudget) == "" {
		service := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			if r.URL.Path == "/models" {
				w.Write([]byte(`{"provider":"mock","seated":["A","B","C"],"models":[],"turn_budget_s":7}`))
				return
			}
			w.Write([]byte(`{}`))
		}))
		defer service.Close()
		engine := exec.Command(os.Args[0], "-test.run=^"+t.Name()+"$", "-test.v")
		engine.Env = append(os.Environ(), startedWithAServedBudget+"=1", "LLM_SERVICE_URL="+service.URL, "LLM_SERVICE_TOKEN=",
			"SUPABASE_URL=", "SUPABASE_SERVICE_KEY=", "HAND_LOG_DIR="+t.TempDir())
		if out, err := engine.CombinedOutput(); err != nil || !strings.Contains(string(out), "--- PASS: "+t.Name()+" ") {
			t.Fatalf("engine started against a model service serving turn_budget_s 7: %v\n%s", err, out)
		}
		return
	}

	log.SetOutput(io.Discard)
	budgets := make(chan time.Duration, 100)
	askLLM = func(_ client.DecisionRequest, budget time.Duration) (*client.LLMDecisionResponse, error) {
		select {
		case budgets <- budget:
		default:
		}
		r := reply("FOLD", 0)
		return &r, nil
	}
	free, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	port := free.Addr().(*net.TCPAddr).Port
	free.Close()
	ctx, cancel := context.WithCancel(context.Background())
	stopped := make(chan error, 1)
	go func() {
		stopped <- (&Server{}).Start(ctx, Config{Port: port, Tables: []tableConfig{{5, 10, 100, false}}, DailyCallCap: 1000, Pace: 1e-6})
	}()
	viewer := &http.Client{Timeout: 30 * time.Second}
	var stream *http.Response
	for start := time.Now(); stream == nil; time.Sleep(10 * time.Millisecond) {
		if stream, err = viewer.Get(fmt.Sprintf("http://127.0.0.1:%d/stream", port)); err != nil && time.Since(start) > 30*time.Second {
			t.Fatalf("no stream in 30s: %v", err)
		}
	}
	defer stream.Body.Close()
	frames := bufio.NewReader(stream.Body)
	for thinking := false; !thinking; {
		f, err := readFrame(frames)
		if err != nil {
			t.Fatalf("no llm_thinking frame: %v", err)
		}
		for _, m := range parseFrames(t, []byte(f)) {
			if m.Type != MsgLLMThinking || thinking {
				continue
			}
			thinking = true
			var p LLMThinkingPayload
			if err := json.Unmarshal(m.Payload, &p); err != nil || p.BudgetMs != 7000 {
				t.Errorf("llm_thinking frame %s showed a turn budget of %d ms, want the served 7000 (%v)", m.Payload, p.BudgetMs, err)
			}
		}
	}
	for call := 1; call <= 5; call++ {
		select {
		case budget := <-budgets:
			if budget != 7*time.Second {
				t.Errorf("/decide call %d had a turn budget of %v, want the served 7s", call, budget)
			}
		case <-time.After(30 * time.Second):
			t.Fatalf("only %d /decide calls in 30s", call-1)
		}
	}
	cancel()
	if err := <-stopped; err != nil {
		t.Fatal(err)
	}
}

func TestPagesAreReadWhileATablePlays(t *testing.T) {
	defer func(ask func(client.DecisionRequest, time.Duration) (*client.LLMDecisionResponse, error), usage func() (json.RawMessage, error)) {
		askLLM, getLLMUsage = ask, usage
	}(askLLM, getLLMUsage)
	getLLMUsage = func() (json.RawMessage, error) { return json.RawMessage(`{}`), nil }
	const allInHand, outageHand, hands = 1, 2, 12

	tables, h := testTables(tableConfig{5, 10, 200, false})
	tbl := tables[0]
	tbl.now, tbl.pause = time.Now, func(time.Duration) {}
	tbl.saver = &fakeSaver{fails: 1}
	tbl.waitToRetry = func(context.Context, time.Duration) bool { return true }
	askLLM = func(client.DecisionRequest, time.Duration) (*client.LLMDecisionResponse, error) {
		r := reply("FOLD", 0)
		switch tbl.gs.HandNumber {
		case allInHand:
			r = reply("ALL_IN", 0)
		case outageHand:
			r.Status = history.StatusAPIError
		}
		r.PromptVersion, r.Provider = "v1", "test"
		return &r, nil
	}
	c := newTestCache(func() ([]history.HandRecord, error) { return nil, nil })
	c.hub, c.tables = h, tables
	c.recompute()
	go c.run()
	saved, runOuts := 0, 0
	tbl.onSaved = func(r history.HandRecord) {
		saved++
		if len(r.Board) == 5 {
			runOuts++
		}
		c.Add(r)
	}

	get := func(handle http.HandlerFunc, url string) func() error {
		return func() error {
			w := httptest.NewRecorder()
			handle(w, httptest.NewRequest("GET", url, nil))
			if w.Code != http.StatusOK {
				return fmt.Errorf("%s: %d %s", url, w.Code, w.Body)
			}
			return nil
		}
	}
	reads := []func() error{
		get((&Server{tables: tables}).handleUsage, "/api/usage"),
		get(c.handle, "/api/stats?table="+tbl.cfg.key()),
		func() error { _, err := h.since(0, true).snapshotFrame(); return err },
	}
	tbl.startGame()
	played := make(chan struct{})
	var started, readers sync.WaitGroup
	for _, read := range reads {
		started.Add(1)
		readers.Go(func() {
			err := read()
			started.Done()
			for err == nil {
				select {
				case <-played:
					return
				default:
					err = read()
				}
			}
			t.Error(err)
		})
	}
	started.Wait()
	go func() {
		defer close(played)
		for range hands {
			tbl.playHand(context.Background())
		}
	}()
	readers.Wait()
	if saved != hands-1 || runOuts != 1 {
		t.Errorf("%d hands saved, %d with a full board; want %d and the one all-in run-out", saved, runOuts, hands-1)
	}
}
