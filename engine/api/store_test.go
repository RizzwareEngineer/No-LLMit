package api

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"syscall"
	"testing"
	"time"

	"github.com/rizzwareengineer/no-LLMit/engine/client"
	"github.com/rizzwareengineer/no-LLMit/engine/game"
	"github.com/rizzwareengineer/no-LLMit/engine/history"
)

type fakeSaver struct {
	fails int
	tries int
	saved []string
}

func (f *fakeSaver) save(h *savedHand) error {
	if f.tries++; f.tries <= f.fails {
		return errors.New("database unavailable")
	}
	f.saved = append(f.saved, h.Record.HandID+"|"+h.SystemPrompt)
	return nil
}

func (f *fakeSaver) describe() string { return "fake" }

func testTable(t *testing.T) *Table {
	gs := game.NewGame(game.GameConfig{PlayerNames: []string{"A", "B", "C"}, StartingStack: 1000, Stakes: game.Stakes{SmallBlind: 5, BigBlind: 10}})
	if err := gs.StartHand(); err != nil {
		t.Fatal(err)
	}
	return &Table{id: "tbl_test", hub: newHub(), floor: &floor{dailyCallCap: 1000}, cfg: tableConfig{5, 10, 100, false}, gs: gs, now: time.Now, pause: time.Sleep, waitToRetry: func(ctx context.Context, _ time.Duration) bool { return ctx.Err() == nil }}
}

func noticeKinds(h *hub) []string {
	var kinds []string
	for _, f := range h.since(0, false).frames {
		var m struct {
			Type    MessageType
			Payload TableNoticePayload
		}
		json.Unmarshal(f[len("data: "):], &m)
		if m.Type == MsgTableNotice {
			kinds = append(kinds, string(m.Payload.Kind))
		}
	}
	return kinds
}

func TestFailingSavePausesUntilItSucceedsWaitingTwiceAsLongEachTryUpToAMinute(t *testing.T) {
	tbl := testTable(t)
	saver := &fakeSaver{fails: 3}
	var notified []string
	tbl.saver = saver
	tbl.onSaved = func(h history.HandRecord) { notified = append(notified, h.HandID) }

	tbl.saveWithRetry(context.Background(), savedHand{Record: history.HandRecord{HandID: "h1"}, SystemPrompt: "sys"})
	if saver.tries != 4 || strings.Join(saver.saved, ",") != "h1|sys" {
		t.Errorf("%d tries, saved %v", saver.tries, saver.saved)
	}
	if strings.Join(notified, ",") != "h1" {
		t.Errorf("onSaved saw %v", notified)
	}
	if got := strings.Join(noticeKinds(tbl.hub), ","); got != "saving," {
		t.Errorf("notices %q, want saving then cleared", got)
	}
	if tbl.notice.Kind != "" {
		t.Errorf("notice left as %q", tbl.notice.Kind)
	}

	tbl.saveWithRetry(context.Background(), savedHand{Record: history.HandRecord{HandID: "h2"}})
	if got := strings.Join(noticeKinds(tbl.hub), ","); got != "saving," || len(notified) != 2 {
		t.Errorf("notices %q, onSaved %v", got, notified)
	}

	stopped, cancel := context.WithCancel(context.Background())
	cancel()
	down := &fakeSaver{fails: 1000}
	tbl.saver = down
	tbl.saveWithRetry(stopped, savedHand{Record: history.HandRecord{HandID: "h3"}})
	if down.tries != 1 || len(notified) != 2 {
		t.Errorf("once the engine stops: %d tries, onSaved %v; want one try and no onSaved", down.tries, notified)
	}

	var waits []string
	tbl.waitToRetry = func(ctx context.Context, wait time.Duration) bool {
		waits = append(waits, wait.String())
		return ctx.Err() == nil
	}
	tbl.saver = &fakeSaver{fails: 8}
	tbl.saveWithRetry(context.Background(), savedHand{Record: history.HandRecord{HandID: "h4"}})
	if got, want := strings.Join(waits, ","), "2s,4s,8s,16s,32s,1m0s,1m0s,1m0s"; got != want {
		t.Errorf("waits between tries %s, want %s", got, want)
	}
}

type downSaver struct {
	tries int
	first chan struct{}
}

func (s *downSaver) save(*savedHand) error {
	if s.tries++; s.tries == 1 {
		close(s.first)
	}
	return errors.New("database unavailable")
}

func (s *downSaver) describe() string { return "down" }

func TestStoppingDuringAFailingSaveEndsTheWaitAtOnce(t *testing.T) {
	tbl := testTable(t)
	saver := &downSaver{first: make(chan struct{})}
	notified := 0
	tbl.saver, tbl.onSaved = saver, func(history.HandRecord) { notified++ }
	tbl.waitToRetry = waitOrStop
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	done := make(chan struct{})
	go func() {
		tbl.saveWithRetry(ctx, savedHand{Record: history.HandRecord{HandID: "h1"}, SystemPrompt: "sys"})
		close(done)
	}()
	<-saver.first
	cancel()
	select {
	case <-done:
	case <-time.After(time.Second):
		t.Fatal("the save kept waiting after the engine stopped")
	}
	if saver.tries != 1 || notified != 0 {
		t.Errorf("%d tries, onSaved %d times; want one try and no onSaved", saver.tries, notified)
	}
}

type cancellingSaver struct {
	cancel  context.CancelFunc
	entered chan struct{}
	release chan struct{}
	saved   []string
}

func (s *cancellingSaver) save(h *savedHand) error {
	s.cancel()
	close(s.entered)
	<-s.release
	s.saved = append(s.saved, h.Record.HandID)
	return nil
}

func (s *cancellingSaver) describe() string { return "cancelling" }

func TestStoppingFinishesTheSaveInProgressAndDealsNoMoreHands(t *testing.T) {
	defer func(old func(client.DecisionRequest, time.Duration) (*client.LLMDecisionResponse, error)) {
		askLLM = old
	}(askLLM)
	askLLM = func(client.DecisionRequest, time.Duration) (*client.LLMDecisionResponse, error) {
		r := reply("FOLD", 0)
		return &r, nil
	}
	tables, _ := testTables(tableConfig{5, 10, 100, false})
	tbl := tables[0]
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	saver := &cancellingSaver{cancel: cancel, entered: make(chan struct{}), release: make(chan struct{})}
	notified := 0
	tbl.saver, tbl.onSaved = saver, func(history.HandRecord) { notified++ }

	ran := make(chan struct{})
	go func() {
		tbl.Run(ctx)
		close(ran)
	}()
	select {
	case <-saver.entered:
	case <-time.After(10 * time.Second):
		t.Fatal("the first hand was never saved")
	}
	waited := make(chan struct{})
	go func() {
		tbl.floor.waitForSaves()
		close(waited)
	}()
	select {
	case <-waited:
		t.Fatal("waitForSaves returned while a save was still running")
	case <-time.After(100 * time.Millisecond):
	}
	close(saver.release)
	for _, done := range []chan struct{}{waited, ran} {
		select {
		case <-done:
		case <-time.After(10 * time.Second):
			t.Fatal("the table did not stop after the save")
		}
	}
	if len(saver.saved) != 1 || notified != 1 || tbl.gs.HandNumber != 1 {
		t.Errorf("saved %v, onSaved %d times, hand #%d; want the one hand saved and no second hand", saver.saved, notified, tbl.gs.HandNumber)
	}
}

type rpcBody struct {
	Hand         history.HandRecord `json:"p_hand"`
	Prompts      []HandPrompt       `json:"p_prompts"`
	SystemPrompt string             `json:"p_system_prompt"`
	Settings     json.RawMessage    `json:"p_settings"`
}

func fakeSupabase(t *testing.T) (*supabaseSaver, *[]rpcBody) {
	t.Helper()
	var got []rpcBody
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/rest/v1/rpc/save_hand" {
			return
		}
		var b rpcBody
		if err := json.NewDecoder(r.Body).Decode(&b); err != nil {
			t.Errorf("save_hand body: %v", err)
		}
		got = append(got, b)
	}))
	t.Cleanup(srv.Close)
	return &supabaseSaver{url: srv.URL, key: "k", http: srv.Client()}, &got
}

func stubPromptInfo(t *testing.T, infos ...any) *int {
	t.Helper()
	calls := 0
	old := fetchPromptInfo
	fetchPromptInfo = func() (client.PromptInfo, error) {
		next := infos[min(calls, len(infos)-1)]
		calls++
		if err, ok := next.(error); ok {
			return client.PromptInfo{}, err
		}
		return next.(client.PromptInfo), nil
	}
	t.Cleanup(func() { fetchPromptInfo = old })
	return &calls
}

var promptV1 = client.PromptInfo{PromptVersion: "v1", SystemPrompt: "You are an expert.", Provider: "openrouter", Settings: json.RawMessage(`{"temperature":0.7}`)}

func TestSaveHandKeepsMockHandsOutOfSupabase(t *testing.T) {
	mockLater := []any{errors.New("down"), client.PromptInfo{PromptVersion: "v1", SystemPrompt: "S", Provider: "mock"}}
	for _, c := range []struct {
		provider  string
		actions   int
		infos     []any
		want      int
		promptVer string
	}{
		{"mock", 1, []any{promptV1}, 0, ""},
		{"openrouter", 0, []any{promptV1}, 1, ""},
		{"openrouter", 1, []any{promptV1}, 1, ""},
		{"", 0, mockLater, 0, ""},
		{"mock", 1, []any{errors.New("down"), promptV1}, 0, "v1"},
	} {
		fetches := stubPromptInfo(t, c.infos...)
		saver, posts := fakeSupabase(t)
		tbl := testTable(t)
		tbl.saver = saver
		tbl.promptVer = c.promptVer
		saved := 0
		tbl.onSaved = func(history.HandRecord) { saved++ }
		tbl.recorder = newHandRecorder(tbl.gs, tbl.id, "", nil)
		tbl.recorder.record.Config.Provider = c.provider
		for range c.actions {
			tbl.recorder.record.Actions = append(tbl.recorder.record.Actions, history.ActionRecord{Status: "ok"})
		}
		if voided := tbl.saveHand(context.Background()); voided || len(*posts) != c.want || saved != c.want || tbl.notice.Kind != "" {
			t.Errorf("provider %q with %d actions: voided %v, %d saves, onSaved %d times, notice %q; want %d saves and no notice", c.provider, c.actions, voided, len(*posts), saved, tbl.notice.Kind, c.want)
		}
		if kinds := noticeKinds(tbl.hub); c.promptVer != "" && (len(kinds) != 0 || *fetches != 0) {
			t.Errorf("mock hand of prompt %s: notices %v, %d fetches; want no notice and no fetch", c.promptVer, kinds, *fetches)
		}
		for _, b := range *posts {
			if b.SystemPrompt != promptV1.SystemPrompt || string(b.Settings) != string(promptV1.Settings) || b.Hand.Config.PromptVersion != "v1" {
				t.Errorf("%s with %d actions: saved prompt %q settings %s version %q", c.provider, c.actions, b.SystemPrompt, b.Settings, b.Hand.Config.PromptVersion)
			}
		}
	}
}

func TestASaveWaitsUntilTheSystemPromptCanBeFetched(t *testing.T) {
	calls := stubPromptInfo(t, errors.New("LLM service not reachable"), client.PromptInfo{PromptVersion: "v1"}, promptV1)
	saver, posts := fakeSupabase(t)
	tbl := testTable(t)
	tbl.saver = saver
	h := savedHand{Record: history.HandRecord{HandID: "h1", Config: history.HandConfig{PromptVersion: "v1", Provider: "openrouter"}}}
	tbl.saveWithRetry(context.Background(), h)
	if *calls != 3 || len(*posts) != 1 || (*posts)[0].SystemPrompt != promptV1.SystemPrompt {
		t.Fatalf("%d fetches, saves %+v", *calls, *posts)
	}
	if got := strings.Join(noticeKinds(tbl.hub), ","); got != "saving," {
		t.Errorf("notices %q, want saving then cleared", got)
	}
	tbl.saveWithRetry(context.Background(), savedHand{Record: history.HandRecord{HandID: "h2", Config: history.HandConfig{PromptVersion: "v1"}}})
	if *calls != 3 || (*posts)[1].SystemPrompt != promptV1.SystemPrompt {
		t.Errorf("the known prompt was fetched again (%d fetches) or not sent: %q", *calls, (*posts)[1].SystemPrompt)
	}
}

func TestAHandOfAnOlderPromptVersionIsSentWithoutAPromptForTheDatabaseToCheck(t *testing.T) {
	stubPromptInfo(t, client.PromptInfo{PromptVersion: "v2", SystemPrompt: "New."})
	saver, posts := fakeSupabase(t)
	tbl := testTable(t)
	tbl.saver = saver
	tbl.saveWithRetry(context.Background(), savedHand{Record: history.HandRecord{HandID: "h1", Config: history.HandConfig{PromptVersion: "v1"}}})
	if len(*posts) != 1 || (*posts)[0].SystemPrompt != "" || (*posts)[0].Hand.Config.PromptVersion != "v1" {
		t.Errorf("saves %+v: a hand never takes another version's prompt", *posts)
	}
}

func TestFileSaverKeepsEachTablesHandsWhole(t *testing.T) {
	s := &fileSaver{dir: t.TempDir()}
	big := strings.Repeat("x", 4_000)
	var wg sync.WaitGroup
	for table := range 4 {
		wg.Add(1)
		go func() {
			defer wg.Done()
			for n := 1; n <= 5; n++ {
				id := fmt.Sprintf("tbl_%d-%06d", table, n)
				h := savedHand{Record: history.HandRecord{HandID: id, TableID: fmt.Sprintf("tbl_%d", table)}}
				for p := 1; p <= 3; p++ {
					h.Prompts = append(h.Prompts, HandPrompt{PromptID: fmt.Sprintf("%s-%02d", id, p), Prompt: big})
				}
				if err := s.save(&h); err != nil {
					t.Error(err)
				}
			}
		}()
	}
	wg.Wait()
	hands, err := loadHandFile(filepath.Join(s.dir, "hands.jsonl"))
	if err != nil || len(hands) != 20 {
		t.Fatalf("%d hands read back: %v", len(hands), err)
	}
	ids := map[string]bool{}
	for _, h := range hands {
		ids[h.HandID] = true
	}
	if len(ids) != 20 {
		t.Errorf("%d distinct hand ids, want 20", len(ids))
	}
	raw, err := os.ReadFile(filepath.Join(s.dir, "prompts.jsonl"))
	if err != nil {
		t.Fatal(err)
	}
	lines := strings.Split(strings.TrimSuffix(string(raw), "\n"), "\n")
	if len(lines) != 60 {
		t.Fatalf("%d prompt lines, want 60", len(lines))
	}
	hand := ""
	for i, line := range lines {
		var p HandPrompt
		if err := json.Unmarshal([]byte(line), &p); err != nil || len(p.Prompt) != len(big) {
			t.Fatalf("prompt line %d is not whole: %v", i, err)
		}
		if i%3 == 0 {
			hand = strings.TrimSuffix(p.PromptID, "-01")
		}
		if want := fmt.Sprintf("%s-%02d", hand, i%3+1); p.PromptID != want {
			t.Fatalf("prompt line %d is %s, want %s: one hand's prompts were split by another's", i, p.PromptID, want)
		}
	}
}

func TestFileSaverRetryKeepsTheHandOnceWithAllItsPrompts(t *testing.T) {
	h := savedHand{Record: history.HandRecord{HandID: "h1"}, Prompts: []HandPrompt{{PromptID: "h1-01", Prompt: "one"}, {PromptID: "h1-02", Prompt: "two"}}}
	for name, breakWrite := range map[string]func(t *testing.T, path string) (mend func()){
		"the prompt file cannot be opened": func(t *testing.T, path string) func() {
			if err := os.Mkdir(path, 0o755); err != nil {
				t.Fatal(err)
			}
			return func() {
				if err := os.Remove(path); err != nil {
					t.Fatal(err)
				}
			}
		},
		"the prompt write stops halfway": func(t *testing.T, _ string) func() {
			var old syscall.Rlimit
			if err := syscall.Getrlimit(syscall.RLIMIT_FSIZE, &old); err != nil {
				t.Fatal(err)
			}
			small := old
			small.Cur = 20
			if err := syscall.Setrlimit(syscall.RLIMIT_FSIZE, &small); err != nil {
				t.Fatal(err)
			}
			return func() {
				if err := syscall.Setrlimit(syscall.RLIMIT_FSIZE, &old); err != nil {
					t.Fatal(err)
				}
			}
		},
	} {
		t.Run(name, func(t *testing.T) {
			s := &fileSaver{dir: t.TempDir()}
			mend := breakWrite(t, filepath.Join(s.dir, "prompts.jsonl"))
			err := s.save(&h)
			mend()
			if err == nil {
				t.Fatal("the save did not fail")
			}
			if hands, err := loadHandFile(filepath.Join(s.dir, "hands.jsonl")); err != nil || len(hands) != 0 {
				t.Errorf("after the failed save: %d hands, %v; want none without their prompts", len(hands), err)
			}
			if err := s.save(&h); err != nil {
				t.Fatal(err)
			}
			if hands, err := loadHandFile(filepath.Join(s.dir, "hands.jsonl")); err != nil || len(hands) != 1 {
				t.Errorf("after the retry: %d hands, %v; want 1", len(hands), err)
			}
			raw, err := os.ReadFile(filepath.Join(s.dir, "prompts.jsonl"))
			if err != nil {
				t.Fatal(err)
			}
			var ids []string
			for _, line := range strings.Split(strings.TrimSuffix(string(raw), "\n"), "\n") {
				var p HandPrompt
				if err := json.Unmarshal([]byte(line), &p); err != nil {
					t.Errorf("prompt line %q: %v", line, err)
				}
				ids = append(ids, p.PromptID)
			}
			if got := strings.Join(ids, ","); got != "h1-01,h1-02" {
				t.Errorf("prompts %s, want h1-01,h1-02", got)
			}
		})
	}

	s := &fileSaver{dir: t.TempDir()}
	if err := s.save(&savedHand{Record: history.HandRecord{HandID: "h2"}}); err != nil {
		t.Fatal(err)
	}
	hands, err := loadHandFile(filepath.Join(s.dir, "hands.jsonl"))
	raw, readErr := os.ReadFile(filepath.Join(s.dir, "prompts.jsonl"))
	if err != nil || readErr != nil || len(hands) != 1 || len(raw) != 0 {
		t.Errorf("a hand without prompts: %d hands, prompts %q, %v, %v", len(hands), raw, err, readErr)
	}
}
