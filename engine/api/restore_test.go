package api

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"maps"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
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

var noon = time.Date(2026, 11, 13, 12, 0, 0, 0, time.UTC)

func decidedAt(at time.Time, latency time.Duration, retries ...int) history.ActionRecord {
	a := history.ActionRecord{DecidedAt: &at, LatencyMs: ptr(int(latency.Milliseconds()))}
	for i, n := range retries {
		a.Attempts = append(a.Attempts, history.AttemptRecord{Attempt: i + 1, ProviderRetries: n})
	}
	return a
}

func handAt(id, table string, started time.Time, actions ...history.ActionRecord) history.HandRecord {
	return history.HandRecord{Schema: history.Schema, HandID: id, TableKey: table, StartedAt: started, EndedAt: started.Add(time.Minute), Actions: actions}
}

func loading(hands ...history.HandRecord) fakeLoader {
	return fakeLoader{
		all: func() ([]history.HandRecord, error) { return hands, nil },
		new: func(_ time.Time, each store.EachHand) error {
			for _, h := range hands {
				each(h)
			}
			return nil
		},
	}
}

func sixCalls(dailyCallCap int) *floor {
	return &floor{hub: newHub(), lineup: client.Lineup{CallsPerTurn: 6}, dailyCallCap: dailyCallCap}
}

func counts(s *Server) map[string]int {
	calls := map[string]int{"all": s.floor.usage(time.Now()).CallsToday}
	for _, t := range s.tables {
		calls[t.cfg.key()] = t.Calls().CallsToday
	}
	return calls
}

func TestASecondServerOnTheSameFolderCountsWhatTheFirstCounted(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		time.Sleep(time.Until(noon))
		dir := t.TempDir()
		var mu sync.Mutex
		turns := 0
		models := foldingModels()
		models.seated = func() (client.Lineup, error) {
			return client.Lineup{Seated: abc, TurnBudget: 45 * time.Second, CallsPerTurn: 6}, nil
		}
		models.decide = func(client.DecisionRequest, time.Duration) (*client.LLMDecisionResponse, error) {
			mu.Lock()
			defer mu.Unlock()
			if turns++; turns%4 == 0 {
				return nil, errors.New("LLM service returned status 500")
			}
			r := []client.LLMDecisionResponse{sent(0), sent(2, 1), sent(0, 2)}[turns%3]
			return &r, nil
		}
		config := Config{Tables: []tableConfig{{5, 10, 200, false}, {10, 20, 200, false}, {25, 50, 200, true}}, DailyCallCap: 1000, Pace: 1}
		server := func() *Server { return NewServer(config, models, store.Open(store.Config{Dir: dir})) }

		first := server()
		first.floor.lineup, _ = models.seated()
		for _, tbl := range first.tables[:2] {
			tbl.seatLineup(abc)
			tbl.startGame()
			for range 5 {
				tbl.playHand(t.Context())
			}
		}
		want := counts(first)
		if want["5-10-200bb"] < 10 || want["10-20-200bb"] < 10 {
			t.Fatalf("the first server counted only %v", want)
		}

		config.DailyCallCap = want["all"] + 5
		ctx, stop := context.WithCancel(t.Context())
		second := server()
		go second.play(ctx)
		time.Sleep(time.Second)
		if got := counts(second); !maps.Equal(got, want) {
			t.Errorf("after the restart %v, want %v", got, want)
		}
		config.Tables = config.Tables[1:]
		config.Tables[0].Off = true
		third := server()
		go third.play(ctx)
		time.Sleep(time.Second)
		if got := counts(third); got["all"] != want["all"] || got["10-20-200bb"] != want["10-20-200bb"] {
			t.Errorf("with one table removed and one off %v, want the calls of %v", got, want)
		}
		stop()
		time.Sleep(24 * time.Hour)
	})
}

func TestOnlyTodaysRequestsOfTheSavedHandsAreRestored(t *testing.T) {
	midnight := noon.Truncate(24 * time.Hour)
	noAnswer := decidedAt(noon, 0)
	noAnswer.LatencyMs = nil
	undated := decidedAt(noon, 0, 1)
	undated.DecidedAt = nil
	for name, c := range map[string]struct {
		hands []history.HandRecord
		want  int
	}{
		"no hand":             {nil, 0},
		"a hand of today":     {[]history.HandRecord{handAt("a", "t", noon, decidedAt(noon, 0, 2, 1), decidedAt(noon, 0, 0))}, 6},
		"a hand of yesterday": {[]history.HandRecord{handAt("a", "t", noon.Add(-24*time.Hour), decidedAt(noon.Add(-24*time.Hour), 0, 2, 2))}, 0},
		"a hand across midnight": {[]history.HandRecord{handAt("a", "t", midnight.Add(-30*time.Second),
			decidedAt(midnight.Add(-time.Second), 0, 2), decidedAt(midnight.Add(time.Second), time.Second, 1), decidedAt(midnight.Add(20*time.Second), 0, 0))}, 3},
		"a turn asked before midnight and answered after": {[]history.HandRecord{handAt("a", "t", midnight.Add(-30*time.Second),
			decidedAt(midnight.Add(time.Second), 1001*time.Millisecond, 2))}, 0},
		"a turn without an answer":                             {[]history.HandRecord{handAt("a", "t", noon, noAnswer)}, 6},
		"an answer without attempts":                           {[]history.HandRecord{handAt("a", "t", noon, decidedAt(noon, 0))}, 1},
		"a decision without a time in a hand that ended today": {[]history.HandRecord{handAt("a", "t", midnight.Add(-time.Second), undated)}, 2},
	} {
		t.Run(name, func(t *testing.T) {
			synctest.Test(t, func(t *testing.T) {
				time.Sleep(time.Until(noon))
				f := sixCalls(1000)
				if !f.restoreCalls(t.Context(), loading(c.hands...)) {
					t.Fatal("not restored")
				}
				today := utcDay(noon)
				if all, atTable := f.callsOn(today), f.tableCallsOn(today, "t"); all != c.want || atTable != c.want {
					t.Errorf("%d calls, %d at the table; want %d", all, atTable, c.want)
				}
				if _, ok := f.reserve("t"); !ok || f.calls != c.want+1 {
					t.Errorf("the next turn started %v with %d calls, want %d", ok, f.calls, c.want+1)
				}
			})
		})
	}
}

func TestAnUnreadableLineAndASavedAttemptWithoutRetriesDoNotStopTheRestore(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		time.Sleep(time.Until(noon))
		at := noon.Format(time.RFC3339)
		line := func(schema int, attempts string) string {
			return fmt.Sprintf(`{"schema":%d,"hand_id":"h","table_key":"t","ended_at":%q,"actions":[{"decided_at":%q,"latency_ms":5%s}]}`, schema, at, at, attempts)
		}
		dir := t.TempDir()
		lines := []string{
			line(4, `,"attempts":[{"attempt":1},{"attempt":2,"provider_retries":2}]`),
			line(3, `,"attempts":[{"attempt":1}]`), `{"voided":true}`, `{"schema":4,"hand_`, line(4, ""),
		}
		if err := os.WriteFile(filepath.Join(dir, "hands.jsonl"), []byte(strings.Join(lines, "\n")), 0o644); err != nil {
			t.Fatal(err)
		}
		f := sixCalls(1000)
		if !f.restoreCalls(t.Context(), store.Open(store.Config{Dir: dir}).Loader) || f.calls != 5 {
			t.Errorf("%d calls restored, want 4 of the first line and 1 of the last", f.calls)
		}
	})
}

func TestADayThatEndsWhileTheHandsLoadIsNotCountedForTheNext(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		midnight := noon.Truncate(24 * time.Hour).Add(24 * time.Hour)
		time.Sleep(time.Until(midnight.Add(-time.Second)))
		loader := loading(
			handAt("old", "t", midnight.Add(-time.Hour), decidedAt(midnight.Add(-time.Hour), 0, 2, 2)),
			handAt("new", "t", midnight, decidedAt(midnight.Add(time.Second), 0, 1)))
		read := loader.new
		loader.new = func(since time.Time, each store.EachHand) error {
			time.Sleep(5 * time.Second)
			return read(since, each)
		}
		f := sixCalls(1000)
		f.restoreCalls(t.Context(), loader)
		if f.callsDay != utcDay(midnight) || f.calls != 2 || f.tableCalls["t"] != 2 {
			t.Errorf("%d calls on %s, want the new day's 2", f.calls, f.callsDay)
		}
	})
}

type databaseStandIn struct {
	mu          sync.Mutex
	hands       []history.HandRecord
	fails, page int
	asked       []time.Time
	since       string
	afterPage   func(*databaseStandIn)
}

func (d *databaseStandIn) RoundTrip(r *http.Request) (*http.Response, error) {
	d.mu.Lock()
	defer d.mu.Unlock()
	w := httptest.NewRecorder()
	q := r.URL.Query()
	if !q.Has("created_at") {
		w.WriteString("[]")
		return w.Result(), nil
	}
	d.asked, d.since = append(d.asked, time.Now()), q.Get("created_at")
	if len(d.asked) <= d.fails {
		w.WriteHeader(http.StatusServiceUnavailable)
		return w.Result(), nil
	}
	rows := []map[string]any{}
	for _, h := range d.hands {
		if q.Has("or") && h.HandID <= lastIDIn(q.Get("or")) {
			continue
		}
		if len(rows) < d.page {
			rows = append(rows, map[string]any{"hand_id": h.HandID, "started_at": h.StartedAt, "doc": h})
		}
	}
	json.NewEncoder(w).Encode(rows)
	if d.afterPage != nil {
		d.afterPage(d)
	}
	return w.Result(), nil
}

func lastIDIn(filter string) string {
	_, id, _ := strings.Cut(filter, `hand_id.gt."`)
	id, _, _ = strings.Cut(id, `"`)
	return id
}

func startOnDatabase(t *testing.T, d *databaseStandIn, dailyCallCap int) (s *Server, turns func() []time.Time) {
	before := http.DefaultTransport
	http.DefaultTransport = d
	ctx, stop := context.WithCancel(t.Context())
	t.Cleanup(func() {
		stop()
		time.Sleep(48 * time.Hour)
		http.DefaultTransport = before
	})
	var mu sync.Mutex
	var asked []time.Time
	models := foldingModels()
	models.seated = func() (client.Lineup, error) {
		return client.Lineup{Seated: abc, TurnBudget: 45 * time.Second, CallsPerTurn: 6}, nil
	}
	models.decide = func(client.DecisionRequest, time.Duration) (*client.LLMDecisionResponse, error) {
		mu.Lock()
		defer mu.Unlock()
		asked = append(asked, time.Now())
		r := sent(0)
		return &r, nil
	}
	s = NewServer(Config{Tables: []tableConfig{{5, 10, 200, false}}, DailyCallCap: dailyCallCap, Pace: 1e-6}, models,
		store.Open(store.Config{SupabaseURL: "http://database.test", SupabaseKey: "k"}))
	go s.play(ctx)
	return s, func() []time.Time {
		mu.Lock()
		defer mu.Unlock()
		return slices.Clone(asked)
	}
}

func fiveHands() (hands []history.HandRecord) {
	for i := range 5 {
		at := noon.Add(time.Duration(i-10) * time.Minute)
		hands = append(hands, handAt(fmt.Sprintf("h%d", i), "5-10-200bb", at, decidedAt(at, 0, 1)))
	}
	return hands
}

func TestNoTurnStartsBeforeTheDatabaseHasNamedTodaysCalls(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		time.Sleep(time.Until(noon))
		saveOne := func(d *databaseStandIn) {
			if len(d.hands) == 5 {
				d.hands = append(d.hands, handAt("h5", "5-10-200bb", noon, decidedAt(noon, 0, 2)))
			}
		}
		database := &databaseStandIn{hands: fiveHands(), fails: 2, page: 2, afterPage: saveOne}
		s, turns := startOnDatabase(t, database, 18)
		time.Sleep(2*statsRetryEvery - time.Millisecond)
		if early := turns(); len(early) != 0 {
			t.Errorf("%d turns before the database answered", len(early))
		}
		time.Sleep(time.Minute)
		if got := counts(s); got["all"] != 13 || got["5-10-200bb"] != 13 || len(turns()) != 0 {
			t.Errorf("%v and %d turns after the database answered; want 13 calls, which leave no room for a turn of 6 under 18", got, len(turns()))
		}
		if want := "gte.2026-11-12T23:59:00Z"; database.since != want {
			t.Errorf("asked for the hands saved since %s, want %s", database.since, want)
		}
		if database.asked[1].Sub(database.asked[0]) != statsRetryEvery {
			t.Errorf("tried again after %v, want %v", database.asked[1].Sub(database.asked[0]), statsRetryEvery)
		}
	})
}

func TestWithTheLimitReachedBeforeTheRestartNoTurnStartsUntilTheNextUTCDay(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		time.Sleep(time.Until(noon))
		_, turns := startOnDatabase(t, &databaseStandIn{hands: fiveHands(), page: 1000}, 10)
		time.Sleep(24 * time.Hour)
		midnight := noon.Truncate(24 * time.Hour).Add(24 * time.Hour)
		if asked := turns(); len(asked) == 0 || asked[0].Before(midnight) || asked[0].After(midnight.Add(11*time.Second)) {
			t.Errorf("turns at %v, want the first within 11 s after %v", asked, midnight)
		}
	})
}
