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
	"reflect"
	"strings"
	"sync"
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
	return &Table{id: "tbl_test", hub: newHub(), floor: &floor{dailyCallCap: 1000}, cfg: tableConfig{5, 10, 100, false}, gs: gs, now: time.Now, pause: time.Sleep, waitToRetry: func(context.Context, time.Duration) {}}
}

func noticeKinds(rows []TablePayload) string {
	var kinds []string
	for _, r := range rows {
		kind := ""
		if r.Notice != nil {
			kind = string(r.Notice.Kind)
		}
		if len(kinds) == 0 || kinds[len(kinds)-1] != kind {
			kinds = append(kinds, kind)
		}
	}
	return strings.Join(kinds, ",")
}

func TestFailingSavePausesUntilItSucceedsWaitingTwiceAsLongEachTryUpToAMinute(t *testing.T) {
	tbl := testTable(t)
	saver := &fakeSaver{fails: 3}
	var notified []string
	tbl.saver = saver
	tbl.onSaved = func(h history.HandRecord) { notified = append(notified, h.HandID) }

	rows := watchRows(t, tbl)
	tbl.saveWithRetry(context.Background(), savedHand{Record: history.HandRecord{HandID: "h1"}, SystemPrompt: "sys"})
	if saver.tries != 4 || strings.Join(saver.saved, ",") != "h1|sys" {
		t.Errorf("%d tries, saved %v", saver.tries, saver.saved)
	}
	if strings.Join(notified, ",") != "h1" {
		t.Errorf("onSaved saw %v", notified)
	}
	if got := noticeKinds(rows()); got != "saving," {
		t.Errorf("notices %q, want saving then cleared", got)
	}
	if tbl.notice.Kind != "" {
		t.Errorf("notice left as %q", tbl.notice.Kind)
	}

	tbl.saveWithRetry(context.Background(), savedHand{Record: history.HandRecord{HandID: "h2"}})
	if got := noticeKinds(rows()); got != "saving," || len(notified) != 2 {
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
	tbl.waitToRetry = func(_ context.Context, wait time.Duration) { waits = append(waits, wait.String()) }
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
	if saver.tries != 2 || notified != 0 {
		t.Errorf("%d tries, onSaved %d times; want two tries and no onSaved", saver.tries, notified)
	}
}

type scriptedSaver struct {
	during []func() error
	tries  int
}

func (s *scriptedSaver) save(*savedHand) error {
	s.tries++
	if s.tries > len(s.during) {
		return errors.New("one try too many")
	}
	return s.during[s.tries-1]()
}

func (s *scriptedSaver) describe() string { return "scripted" }

func TestATryThatBeginsAfterTheStopSignalIsTheLastAndNothingWaitsForIt(t *testing.T) {
	down := errors.New("database unavailable")
	fails, succeeds := func() error { return down }, func() error { return nil }
	for _, c := range []struct {
		name             string
		stopBefore       bool
		stopWhileWaiting bool
		during           func(stop func()) []func() error
		saved            int
	}{
		{"before the first try, which succeeds", true, false, func(func()) []func() error { return []func() error{succeeds} }, 1},
		{"before the first try, which fails", true, false, func(func()) []func() error { return []func() error{fails} }, 0},
		{"during a try that succeeds", false, false, func(stop func()) []func() error {
			return []func() error{func() error { stop(); return nil }}
		}, 1},
		{"during a try that fails, and the next succeeds", false, false, func(stop func()) []func() error {
			return []func() error{func() error { stop(); return down }, succeeds}
		}, 1},
		{"during a try that fails, and the next fails too", false, false, func(stop func()) []func() error {
			return []func() error{func() error { stop(); return down }, fails}
		}, 0},
		{"while the save waits, and the next try succeeds", false, true, func(func()) []func() error { return []func() error{fails, succeeds} }, 1},
		{"while the save waits, and the next try fails", false, true, func(func()) []func() error { return []func() error{fails, fails} }, 0},
	} {
		t.Run(c.name, func(t *testing.T) {
			ctx, stop := context.WithCancel(context.Background())
			defer stop()
			if c.stopBefore {
				stop()
			}
			tbl := testTable(t)
			tbl.waitToRetry = func(ctx context.Context, wait time.Duration) {
				if c.stopWhileWaiting {
					time.AfterFunc(20*time.Millisecond, stop)
				}
				waitOrStop(ctx, wait)
			}
			saver, notified := &scriptedSaver{during: c.during(stop)}, 0
			tbl.saver, tbl.onSaved = saver, func(history.HandRecord) { notified++ }
			start := time.Now()
			tbl.saveWithRetry(ctx, savedHand{Record: history.HandRecord{HandID: "h1"}})
			if took := time.Since(start); saver.tries != len(saver.during) || notified != c.saved || took > firstSaveWait/2 {
				t.Errorf("%d tries, onSaved %d times, took %v; want %d tries, %d and no wait", saver.tries, notified, took, len(saver.during), c.saved)
			}
		})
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
	var mu sync.Mutex
	var got []rpcBody
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/rest/v1/rpc/save_hand" {
			return
		}
		var b rpcBody
		body := json.NewDecoder(r.Body)
		body.DisallowUnknownFields()
		if err := body.Decode(&b); err != nil {
			t.Errorf("save_hand body: %v", err)
		}
		mu.Lock()
		defer mu.Unlock()
		got = append(got, b)
	}))
	t.Cleanup(srv.Close)
	return &supabaseSaver{url: srv.URL, key: "k", http: srv.Client()}, &got
}

var (
	promptA = client.PromptInfo{PromptVersion: "vA", SystemPrompt: "You are an expert.", Provider: "openrouter", Settings: json.RawMessage(`{"temperature":0.7}`)}
	promptB = client.PromptInfo{PromptVersion: "vB", SystemPrompt: "You are a poker player.", Provider: "another", Settings: json.RawMessage(`{"temperature":0.9}`)}
)

func (b rpcBody) promptInfo() client.PromptInfo {
	return client.PromptInfo{PromptVersion: b.Hand.Config.PromptVersion, SystemPrompt: b.SystemPrompt, Provider: b.Hand.Config.Provider, Settings: b.Settings}
}

func decidedWith(t *testing.T, infoOf func(req client.DecisionRequest, call int) *client.PromptInfo) {
	t.Helper()
	oldAsk, oldRender := askLLM, renderPrompt
	t.Cleanup(func() { askLLM, renderPrompt = oldAsk, oldRender })
	renderPrompt = func(client.DecisionRequest) (string, error) { return "", nil }
	var mu sync.Mutex
	calls := map[int]int{}
	askLLM = func(req client.DecisionRequest, _ time.Duration) (*client.LLMDecisionResponse, error) {
		mu.Lock()
		defer mu.Unlock()
		calls[req.SmallBlind]++
		info := infoOf(req, calls[req.SmallBlind])
		if info == nil {
			return nil, errors.New("LLM service returned status 500")
		}
		r := reply("CALL", 0)
		if req.ToCall == 0 {
			r = reply("CHECK", 0)
		}
		r.PromptInfo = *info
		return &r, nil
	}
}

func TestAHandIsSavedWithAllFourPromptFactsOfItsFirstDecisionThatBringsAVersion(t *testing.T) {
	decidedWith(t, func(_ client.DecisionRequest, call int) *client.PromptInfo {
		return []*client.PromptInfo{nil, &promptA, &promptB}[min(call, 3)-1]
	})
	saver, posts := fakeSupabase(t)
	tables, _ := testTables(tableConfig{5, 10, 100, false})
	tbl := tables[0]
	tbl.saver = saver
	tbl.startGame()
	tbl.playHand(context.Background())
	if len(*posts) != 1 || len((*posts)[0].Hand.Actions) < 3 {
		t.Fatalf("saves %+v, want one hand of three decisions or more", *posts)
	}
	if got := (*posts)[0].promptInfo(); !reflect.DeepEqual(got, promptA) {
		t.Errorf("saved with %+v, want %+v", got, promptA)
	}
}

func TestAHandWithoutADecisionIsSavedWithAllFourPromptFactsOfTheTablesLastDecision(t *testing.T) {
	decidedWith(t, func(_ client.DecisionRequest, call int) *client.PromptInfo {
		return []*client.PromptInfo{&promptA, &promptB}[min(call, 2)-1]
	})
	saver, posts := fakeSupabase(t)
	tables, _ := testTables(tableConfig{5, 10, 100, false})
	tbl := tables[0]
	tbl.saver = saver
	tbl.startGame()
	tbl.playHand(context.Background())
	tbl.gs = game.NewGame(game.GameConfig{PlayerNames: []string{"A", "B"}, StartingStack: 1000, Stakes: game.Stakes{SmallBlind: 5, BigBlind: 10}})
	tbl.gs.Players[0].Stack, tbl.gs.Players[1].Stack = 3, 7
	tbl.playHand(context.Background())
	if len(*posts) != 2 || len((*posts)[1].Hand.Actions) != 0 {
		t.Fatalf("saves %+v, want two hands, the second without a decision", *posts)
	}
	for i, want := range []client.PromptInfo{promptA, promptB} {
		if got := (*posts)[i].promptInfo(); !reflect.DeepEqual(got, want) {
			t.Errorf("hand %d saved with %+v, want %+v", i+1, got, want)
		}
	}
}

func TestTwoTablesThatSaveAtTheSameTimeKeepTheirOwnPromptFacts(t *testing.T) {
	infos := map[int]client.PromptInfo{5: promptA, 25: promptB}
	decidedWith(t, func(req client.DecisionRequest, _ int) *client.PromptInfo {
		info := infos[req.SmallBlind]
		return &info
	})
	saver, posts := fakeSupabase(t)
	tables, _ := testTables(tableConfig{5, 10, 100, false}, tableConfig{25, 50, 100, false})
	var wg sync.WaitGroup
	for _, tbl := range tables {
		tbl.saver = saver
		tbl.startGame()
		wg.Go(func() {
			for range 5 {
				tbl.playHand(context.Background())
			}
		})
	}
	wg.Wait()
	if len(*posts) != 10 {
		t.Fatalf("%d hands saved, want 10", len(*posts))
	}
	for _, b := range *posts {
		if got, want := b.promptInfo(), infos[b.Hand.Config.SmallBlind]; !reflect.DeepEqual(got, want) {
			t.Errorf("hand %s saved with %+v, want %+v", b.Hand.HandID, got, want)
		}
	}
}

func TestSaveHandKeepsMockHandsOutOfSupabase(t *testing.T) {
	mock, olderService := promptA, client.PromptInfo{PromptVersion: "vA", Provider: "openrouter"}
	mock.Provider = "mock"
	withoutText := olderService
	withoutText.Settings = json.RawMessage(`null`)
	for _, c := range []struct {
		name          string
		hand, atTable client.PromptInfo
		want          []client.PromptInfo
	}{
		{"a mock hand", mock, promptA, nil},
		{"a hand without a decision at a mock table", client.PromptInfo{}, mock, nil},
		{"a hand of a real provider", promptA, mock, []client.PromptInfo{promptA}},
		{"a hand of a service that sends no text", olderService, promptB, []client.PromptInfo{withoutText}},
	} {
		saver, posts := fakeSupabase(t)
		tbl := testTable(t)
		tbl.saver, tbl.promptInfo = saver, c.atTable
		saved := 0
		tbl.onSaved = func(history.HandRecord) { saved++ }
		tbl.recorder = newHandRecorder(tbl.gs, tbl.id, "", nil)
		tbl.recorder.promptInfo = c.hand
		voided := tbl.saveHand(context.Background())
		var got []client.PromptInfo
		for _, b := range *posts {
			got = append(got, b.promptInfo())
		}
		if voided || !reflect.DeepEqual(got, c.want) || saved != len(c.want) || tbl.hub.seq != 0 {
			t.Errorf("%s: voided %v, sent %+v, onSaved %d times, %d changes on the stream; want %+v and no notice", c.name, voided, got, saved, tbl.hub.seq, c.want)
		}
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
				h := savedHand{Record: history.HandRecord{Schema: history.Schema, HandID: id, TableID: fmt.Sprintf("tbl_%d", table)}}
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
	s := &fileSaver{dir: t.TempDir()}
	h := savedHand{Record: history.HandRecord{Schema: history.Schema, HandID: "h1"}, Prompts: []HandPrompt{{PromptID: "h1-01"}, {PromptID: "h1-02"}}}
	hands, prompts := filepath.Join(s.dir, "hands.jsonl"), filepath.Join(s.dir, "prompts.jsonl")
	if err := os.Mkdir(prompts, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := s.save(&h); err == nil {
		t.Fatal("the save did not fail")
	}
	if got, err := loadHandFile(hands); err != nil || len(got) != 0 {
		t.Errorf("after the failed save: %d hands, %v; want none without their prompts", len(got), err)
	}
	if err := os.Remove(prompts); err != nil {
		t.Fatal(err)
	}
	if err := s.save(&h); err != nil {
		t.Fatal(err)
	}
	if got, err := loadHandFile(hands); err != nil || len(got) != 1 {
		t.Errorf("after the retry: %d hands, %v; want 1", len(got), err)
	}
	raw, err := os.ReadFile(prompts)
	if err != nil {
		t.Fatal(err)
	}
	if lines := strings.Split(strings.TrimSuffix(string(raw), "\n"), "\n"); len(lines) != 2 || !strings.Contains(lines[0], "h1-01") || !strings.Contains(lines[1], "h1-02") {
		t.Errorf("prompt lines %q, want h1-01 and h1-02 once each", lines)
	}
}

func loadHandFile(path string) ([]history.HandRecord, error) {
	var out []history.HandRecord
	err := eachHandIn(path, func(h history.HandRecord) { out = append(out, h) })
	return out, err
}
