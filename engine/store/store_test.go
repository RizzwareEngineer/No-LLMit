package store

import (
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"reflect"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/rizzwareengineer/no-LLMit/engine/history"
)

func handOf(id, provider string) *Hand {
	return &Hand{
		Record:   history.HandRecord{Schema: history.Schema, HandID: id, Config: history.HandConfig{Provider: provider}},
		Prompts:  []history.HandPrompt{{PromptID: id + "-01"}},
		Settings: json.RawMessage(`{}`),
	}
}

func useAll(t *testing.T, s Store) (ids []string) {
	t.Helper()
	if err := s.Saver.Save(handOf("h1", "openrouter")); err != nil {
		t.Error(err)
	}
	if added, err := s.Waitlist.Add("ada@example.com"); err != nil || !added {
		t.Errorf("added %v, %v", added, err)
	}
	if n, err := s.Waitlist.Count(); err != nil || n != 1 {
		t.Errorf("%d on the waitlist, %v; want 1", n, err)
	}
	hands, err := collect(s.Loader.LoadAll)
	if err != nil {
		t.Error(err)
	}
	for _, h := range hands {
		ids = append(ids, h.HandID)
	}
	return ids
}

func TestWithAnAddressHandsStatisticsAndWaitlistAllGoThereWithTheKey(t *testing.T) {
	var asked []string
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		asked = append(asked, r.Method+" "+r.URL.Path)
		if r.Header.Get("apikey") != "k" || r.Header.Get("Authorization") != "Bearer k" {
			t.Errorf("%s %s came without the key", r.Method, r.URL)
		}
		switch {
		case r.Method == "POST" && r.URL.Path == "/rest/v1/dataset_waitlist":
			w.WriteHeader(http.StatusCreated)
		case r.URL.Path == "/rest/v1/dataset_waitlist":
			w.Header().Set("Content-Range", "0-0/1")
		case r.URL.Path == "/rest/v1/hands" && !r.URL.Query().Has("or"):
			w.Write([]byte(`[{"hand_id":"h9","started_at":"2026-12-01T00:00:00Z","doc":{"schema":4,"hand_id":"h9"}}]`))
		case r.URL.Path == "/rest/v1/hands":
			w.Write([]byte(`[]`))
		}
	}))
	defer srv.Close()
	dir := filepath.Join(t.TempDir(), "data")
	s := Open(Config{SupabaseURL: srv.URL, SupabaseKey: "k", Dir: dir})
	if ids := useAll(t, s); !slices.Equal(ids, []string{"h9"}) {
		t.Errorf("read back %v, want the database's h9", ids)
	}
	want := []string{"POST /rest/v1/rpc/save_hand", "POST /rest/v1/dataset_waitlist", "GET /rest/v1/dataset_waitlist", "GET /rest/v1/hands", "GET /rest/v1/hands"}
	if !slices.Equal(asked, want) {
		t.Errorf("asked %q, want %q", asked, want)
	}
	if err := s.Saver.Save(handOf("m1", "mock")); !errors.Is(err, ErrMockHand) || len(asked) != len(want) {
		t.Errorf("a mock hand: %v after %d requests, want it refused and not sent", err, len(asked)-len(want))
	}
	if _, err := os.Stat(dir); !os.IsNotExist(err) {
		t.Errorf("the folder was made: %v", err)
	}
}

func TestWithoutAnAddressHandsGoIntoTheFolderAndTheWaitlistStaysInMemory(t *testing.T) {
	dir := filepath.Join(t.TempDir(), "data")
	s := Open(Config{Dir: dir})
	if hands, err := collect(s.Loader.LoadAll); err != nil || len(hands) != 0 {
		t.Errorf("before the first hand: %d hands, %v", len(hands), err)
	}
	if ids := useAll(t, s); !slices.Equal(ids, []string{"h1"}) {
		t.Errorf("read back %v, want the saved h1", ids)
	}
	if err := s.Saver.Save(handOf("m1", "mock")); err != nil {
		t.Error(err)
	}
	var files []string
	entries, _ := os.ReadDir(dir)
	for _, e := range entries {
		files = append(files, e.Name())
	}
	if !slices.Equal(files, []string{"hands.jsonl", "prompts.jsonl"}) {
		t.Errorf("the folder holds %v", files)
	}
	if hands, err := collect(Open(Config{Dir: dir}).Loader.LoadAll); err != nil || len(hands) != 2 || !reflect.DeepEqual(hands[1], handOf("m1", "mock").Record) {
		t.Errorf("a new start reads %+v, %v; want the mock hand too", hands, err)
	}
	late := handOf("late", "mock")
	late.Record.EndedAt = time.Date(2026, 11, 13, 0, 0, 0, 0, time.UTC)
	if err := s.Saver.Save(late); err != nil {
		t.Error(err)
	}
	for since, want := range map[time.Time]int{{}: 3, late.Record.EndedAt: 1, late.Record.EndedAt.Add(1): 0} {
		if hands, err := collect(func(each EachHand) error { return s.Loader.LoadNew(since, each) }); err != nil || len(hands) != want {
			t.Errorf("%d hands ended since %v, %v; want %d", len(hands), since, err, want)
		}
	}
	if n, err := Open(Config{Dir: dir}).Waitlist.Count(); err != nil || n != 0 {
		t.Errorf("a new start counts %d on the waitlist, %v; want the list only in memory", n, err)
	}
}

func TestAHandsFileThatCannotBeReadIsAnErrorNotAnEmptyDay(t *testing.T) {
	dir := t.TempDir()
	if err := os.Mkdir(filepath.Join(dir, "hands.jsonl"), 0o755); err != nil {
		t.Fatal(err)
	}
	saved := Open(Config{Dir: dir}).Loader
	if hands, err := collect(func(each EachHand) error { return saved.LoadNew(time.Time{}, each) }); err == nil || len(hands) != 0 {
		t.Errorf("%d hands and %v, want an error", len(hands), err)
	}
}

func TestAFailureNeverShowsTheKey(t *testing.T) {
	refusing := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) { w.WriteHeader(http.StatusUnauthorized) }))
	defer refusing.Close()
	gone := httptest.NewServer(nil)
	gone.Close()
	for _, url := range []string{refusing.URL, gone.URL} {
		s := Open(Config{SupabaseURL: url, SupabaseKey: "s3cret-key"})
		_, added := s.Waitlist.Add("ada@example.com")
		_, counted := s.Waitlist.Count()
		for _, err := range []error{s.Saver.Save(handOf("h1", "openrouter")), s.Loader.LoadAll(func(history.HandRecord) {}), added, counted} {
			if err == nil || strings.Contains(err.Error(), "s3cret-key") {
				t.Errorf("%s: %v; want an error without the key", url, err)
			}
		}
	}
}
