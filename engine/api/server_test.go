package api

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"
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
