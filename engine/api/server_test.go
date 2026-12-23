package api

import (
	"bufio"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"net"
	"net/http"
	"net/http/httptest"
	"sync"
	"testing"
	"time"

	"github.com/rizzwareengineer/no-LLMit/engine/client"
	"github.com/rizzwareengineer/no-LLMit/engine/history"
	"github.com/rizzwareengineer/no-LLMit/engine/store"
)

func TestUsageRequestsDoNotQueueBehindAFetch(t *testing.T) {
	release := make(chan struct{})
	usage := func() (json.RawMessage, error) {
		<-release
		return json.RawMessage(`"new"`), nil
	}
	s := &Server{floor: &floor{models: fakeModels{usage: usage}}, usageLLM: json.RawMessage(`"old"`)}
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

func TestUsageReportsEveryTableBesideTheSharedCount(t *testing.T) {
	usage := func() (json.RawMessage, error) { return nil, nil }
	tables, _ := testTables(defaultTables[:3]...)
	today := tables[0].now().UTC().Format("2006-01-02")
	tables[1].reserve(today)
	tables[1].settle(today, true)
	tables[2].reserve(today)
	tables[0].floor.models = fakeModels{usage: usage}
	s := &Server{floor: tables[0].floor, tables: tables, now: tables[0].now}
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

type watchedModels struct {
	client.Client
	budgets chan time.Duration
}

func (w watchedModels) Decide(_ client.DecisionRequest, budget time.Duration) (*client.LLMDecisionResponse, error) {
	select {
	case w.budgets <- budget:
	default:
	}
	r := reply("FOLD", 0)
	return &r, nil
}

func TestTheTurnBudgetTheModelServiceNamesReachesEveryDecideCall(t *testing.T) {
	service := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/models" {
			w.Write([]byte(`{"provider":"mock","seated":["A","B","C"],"models":[],"turn_budget_s":7}`))
			return
		}
		w.Write([]byte(`{}`))
	}))
	defer service.Close()
	defer log.SetOutput(log.Writer())
	log.SetOutput(io.Discard)
	budgets := make(chan time.Duration, 100)
	saved := store.Open("", "", t.TempDir())
	free, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	port := free.Addr().(*net.TCPAddr).Port
	free.Close()
	ctx, cancel := context.WithCancel(context.Background())
	stopped := make(chan error, 1)
	go func() {
		stopped <- NewServer(watchedModels{client.New(service.URL, ""), budgets}, saved).Start(ctx, Config{Port: port, Tables: []tableConfig{{5, 10, 100, false}}, DailyCallCap: 1000, Pace: 1e-6})
	}()
	viewer := &http.Client{Timeout: 30 * time.Second}
	var stream *http.Response
	for start := time.Now(); stream == nil; time.Sleep(10 * time.Millisecond) {
		if stream, err = viewer.Get(fmt.Sprintf("http://127.0.0.1:%d/live", port)); err != nil && time.Since(start) > 30*time.Second {
			t.Fatalf("no stream in 30s: %v", err)
		}
	}
	defer stream.Body.Close()
	updates := bufio.NewReader(stream.Body)
	for turn := (*TurnPayload)(nil); turn == nil; {
		b, err := readBlock(updates)
		if err != nil {
			t.Fatalf("no turn: %v", err)
		}
		if turn = parseBlock(t, b).Tables["5-10-100bb"].Turn; turn != nil && turn.BudgetMs != 7000 {
			t.Errorf("the first turn %+v showed a budget of %d ms, want the served 7000", turn, turn.BudgetMs)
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
	usage := func() (json.RawMessage, error) { return json.RawMessage(`{}`), nil }
	const allInHand, outageHand, hands = 1, 2, 12

	tables, h := testTables(tableConfig{5, 10, 200, false})
	tbl := tables[0]
	tbl.now, tbl.pause = time.Now, func(time.Duration) {}
	tbl.floor.saver = &fakeSaver{fails: 1}
	tbl.waitToRetry = func(context.Context, time.Duration) {}
	decide := func(client.DecisionRequest, time.Duration) (*client.LLMDecisionResponse, error) {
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
	tbl.floor.models = fakeModels{decide: decide, usage: usage}
	c := newTestCache(func() ([]history.HandRecord, error) { return nil, nil })
	c.hub, c.tableKeys = h, []string{tbl.cfg.key()}
	c.recompute()
	go c.run()
	saved, runOuts := 0, 0
	tbl.floor.onSaved = func(r history.HandRecord) {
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
		get((&Server{floor: tbl.floor, tables: tables, now: time.Now}).handleUsage, "/api/usage"),
		get(c.handleTimeline, "/api/stats/timeline"),
		func() error {
			if len(received(t, h.since(0, true, false))) != 2 {
				return errors.New("the first update is not the tables and the statistics")
			}
			return nil
		},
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
