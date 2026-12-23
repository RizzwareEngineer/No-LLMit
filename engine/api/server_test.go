package api

import (
	"bufio"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"net/http"
	"net/http/httptest"
	"reflect"
	"slices"
	"strings"
	"sync"
	"testing"
	"testing/synctest"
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
	s := NewServer(Config{}, fakeModels{usage: usage}, store.Store{})
	s.usageLLM = json.RawMessage(`"old"`)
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
	s := NewServer(Config{Tables: []tableConfig{{5, 10, 100, false}}, DailyCallCap: 1000, Pace: 1e-6},
		watchedModels{client.Client{URL: service.URL}, budgets}, store.Open(store.Config{Dir: t.TempDir()}))
	site := httptest.NewServer(s.routes())
	defer site.Close()
	stream, err := (&http.Client{Timeout: 30 * time.Second}).Get(site.URL + "/live")
	if err != nil {
		t.Fatal(err)
	}
	defer stream.Body.Close()
	ctx, cancel := context.WithCancel(context.Background())
	stopped := make(chan error, 1)
	go func() { stopped <- s.Start(ctx) }()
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
	synctest.Test(t, func(t *testing.T) {
		usage := func() (json.RawMessage, error) { return json.RawMessage(`{}`), nil }
		const allInHand, outageHand, hands = 1, 2, 12

		var tbl *Table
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
		none := fakeLoader{all: func() ([]history.HandRecord, error) { return nil, nil }}
		s := NewServer(Config{Tables: []tableConfig{{5, 10, 200, false}}, DailyCallCap: 1000, Pace: 1},
			fakeModels{decide: decide, usage: usage}, store.Store{Saver: &fakeSaver{fails: 1}, Loader: none})
		tbl = s.tables[0]
		tbl.seatLineup([]string{"A", "B", "C"})
		c, h := s.stats, s.floor.hub
		c.recompute()
		go c.run(t.Context(), nil)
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
			get(s.handleUsage, "/api/usage"),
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
					case <-time.After(100 * time.Millisecond):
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
	})
}

func foldingModels() fakeModels {
	return fakeModels{
		decide: func(client.DecisionRequest, time.Duration) (*client.LLMDecisionResponse, error) {
			r := reply("FOLD", 0)
			return &r, nil
		},
		usage:  func() (json.RawMessage, error) { return json.RawMessage(`{}`), nil },
		seated: func() ([]string, time.Duration, error) { return []string{"A", "B", "C"}, 7 * time.Second, nil },
	}
}

func TestTheSettingsReachTheServer(t *testing.T) {
	c, err := LoadConfig(from(map[string]string{
		"DAILY_CALL_CAP": "7", "TABLE_OPEN_HOUR": "9", "TABLE_CLOSE_HOUR": "21", "TABLE_TIMEZONE": "America/New_York",
		"FIXTURE_SEED": "11", "WAITLIST_DAILY_MAX": "1", "SITE_URL": "https://site.example",
	}))
	if err != nil {
		t.Fatal(err)
	}
	s := NewServer(c, foldingModels(), store.Open(store.Config{}))
	s.now = func() time.Time { return time.Date(2026, 11, 13, 15, 0, 0, 0, time.UTC) }
	if s.floor.seed != 11 {
		t.Errorf("seed %d, want 11", s.floor.seed)
	}
	site := httptest.NewServer(s.routes())
	defer site.Close()
	viewer, err := http.Get(site.URL + "/live")
	if err != nil {
		t.Fatal(err)
	}
	defer viewer.Body.Close()

	resp, err := http.Get(site.URL + "/api/usage")
	if err != nil {
		t.Fatal(err)
	}
	defer resp.Body.Close()
	var got struct{ Table TableUsage }
	if err := json.NewDecoder(resp.Body).Decode(&got); err != nil {
		t.Fatal(err)
	}
	want := TableUsage{
		DailyCallCap: 7,
		Open:         true,
		OpensAt:      time.Date(2026, 11, 13, 14, 0, 0, 0, time.UTC).UnixMilli(),
		ClosesAt:     time.Date(2026, 11, 14, 2, 0, 0, 0, time.UTC).UnixMilli(),
		Spectators:   1,
	}
	if got.Table != want {
		t.Errorf("usage %+v, want %+v", got.Table, want)
	}

	for _, signUp := range []struct {
		email string
		want  int
	}{{"ada@example.com", http.StatusCreated}, {"bob@example.com", http.StatusTooManyRequests}} {
		req, err := http.NewRequest("POST", site.URL+"/api/waitlist", strings.NewReader(`{"email":"`+signUp.email+`"}`))
		if err != nil {
			t.Fatal(err)
		}
		req.Header.Set("Content-Type", "application/json")
		req.Header.Set("Origin", "https://site.example")
		resp, err := http.DefaultClient.Do(req)
		if err != nil {
			t.Fatal(err)
		}
		resp.Body.Close()
		if resp.StatusCode != signUp.want {
			t.Errorf("%s signs up from the site: %d, want %d", signUp.email, resp.StatusCode, signUp.want)
		}
	}
}

type heldSaver struct {
	store.HandSaver
	tries         int
	held, release chan struct{}
}

func (s *heldSaver) Save(h *store.Hand) error {
	if s.tries++; s.tries == 2 {
		close(s.held)
		<-s.release
	}
	return s.HandSaver.Save(h)
}

func TestASavedHandReachesTheStatisticsAndTheStopWaitsForTheSaveInProgress(t *testing.T) {
	saved := store.Open(store.Config{Dir: t.TempDir()})
	saver := &heldSaver{HandSaver: saved.Saver, held: make(chan struct{}), release: make(chan struct{})}
	saved.Saver = saver
	s := NewServer(Config{Tables: []tableConfig{{5, 10, 100, false}}, DailyCallCap: 1000, Pace: 1e-6}, foldingModels(), saved)
	ctx, stop := context.WithCancel(context.Background())
	defer stop()
	stopped := make(chan error, 1)
	go func() { stopped <- s.Start(ctx) }()

	select {
	case <-saver.held:
	case <-time.After(5 * time.Second):
		t.Fatal("no second save in 5 s")
	}
	waitFor(t, "one hand in the statistics", func() bool { _, all := fullStats(t, s.stats); return all.Scope.Hands == 1 })
	if _, all := fullStats(t, s.stats); !slices.Equal(all.Seated, []string{"A", "B", "C"}) || len(all.Tables) != 1 || all.Tables[0].Key != "5-10-100bb" {
		t.Errorf("seated %v, tables %v; want A, B, C and 5-10-100bb", all.Seated, all.Tables)
	}
	stop()
	select {
	case err := <-stopped:
		t.Errorf("Start came back while a hand was being saved: %v", err)
	case <-time.After(300 * time.Millisecond):
	}
	close(saver.release)
	select {
	case err := <-stopped:
		if err != nil {
			t.Error(err)
		}
	case <-time.After(3 * time.Second):
		t.Error("Start did not come back within 3 s of the last save")
	}
}

func TestTwoTablesSeatTheLineupOnePlaceApart(t *testing.T) {
	models := foldingModels()
	models.decide = func(client.DecisionRequest, time.Duration) (*client.LLMDecisionResponse, error) {
		return nil, errors.New("no reply")
	}
	saved := store.Open(store.Config{Dir: t.TempDir()})
	s := NewServer(Config{Tables: []tableConfig{{5, 10, 100, false}, {10, 20, 100, false}}, DailyCallCap: 1000, Pace: 1e-6}, models, saved)
	ctx, stop := context.WithCancel(context.Background())
	stopped := make(chan error, 1)
	go func() { stopped <- s.Start(ctx) }()
	seated := func() map[string][]string {
		out := map[string][]string{}
		for key, row := range received(t, s.floor.hub.since(0, true, false))[0].Tables {
			for _, p := range row.State.Players {
				out[key] = append(out[key], p.Name)
			}
		}
		return out
	}
	waitFor(t, "both tables", func() bool { return len(seated()) == 2 })
	if got, want := seated(), map[string][]string{"5-10-100bb": {"A", "B", "C"}, "10-20-100bb": {"B", "C", "A"}}; !reflect.DeepEqual(got, want) {
		t.Errorf("seated %v, want %v", got, want)
	}
	stop()
	if err := <-stopped; err != nil {
		t.Error(err)
	}
}
