package api

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"reflect"
	"strings"
	"sync"
	"testing"
	"testing/synctest"
	"time"

	"github.com/rizzwareengineer/no-LLMit/engine/client"
	"github.com/rizzwareengineer/no-LLMit/engine/game"
	"github.com/rizzwareengineer/no-LLMit/engine/history"
	"github.com/rizzwareengineer/no-LLMit/engine/store"
)

type fakeSaver struct {
	mu    sync.Mutex
	fails int
	tries int
	asked []time.Time
	stop  func()
	saved []string
}

func (f *fakeSaver) Save(h *store.Hand) error {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.asked = append(f.asked, time.Now())
	if f.tries++; f.tries <= f.fails {
		if f.stop != nil {
			f.stop()
		}
		return errors.New("database unavailable")
	}
	f.saved = append(f.saved, h.Record.HandID+"|"+h.SystemPrompt)
	return nil
}

func testTable(t *testing.T) *Table {
	gs := game.NewGame(game.GameConfig{PlayerNames: []string{"A", "B", "C"}, StartingStack: 1000, Stakes: game.Stakes{SmallBlind: 5, BigBlind: 10}})
	if err := gs.StartHand(); err != nil {
		t.Fatal(err)
	}
	return &Table{id: "tbl_test", floor: &floor{lineup: client.Lineup{RequestsPerTurn: 2}, hub: newHub(), models: fakeModels{}, onSaved: func(history.HandRecord) {}, dailyCallCap: 1000, tableCalls: map[string]int{}}, cfg: tableConfig{5, 10, 100, false}, gs: gs}
}

func noticeKinds(rows []seenRow) string {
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
	synctest.Test(t, func(t *testing.T) {
		tbl := testTable(t)
		saver := &fakeSaver{fails: 3}
		var notified []string
		tbl.floor.saver = saver
		tbl.floor.onSaved = func(h history.HandRecord) { notified = append(notified, h.HandID) }

		rows := watchRows(t, tbl.floor.hub)
		tbl.saveWithRetry(context.Background(), store.Hand{Record: history.HandRecord{HandID: "h1"}, SystemPrompt: "sys"})
		if saver.tries != 4 || strings.Join(saver.saved, ",") != "h1|sys" {
			t.Errorf("%d tries, saved %v", saver.tries, saver.saved)
		}
		if strings.Join(notified, ",") != "h1" {
			t.Errorf("onSaved saw %v", notified)
		}
		if got := noticeKinds(rows(tbl)); got != "saving," {
			t.Errorf("notices %q, want saving then cleared", got)
		}
		if tbl.notice.Kind != "" {
			t.Errorf("notice left as %q", tbl.notice.Kind)
		}

		tbl.saveWithRetry(context.Background(), store.Hand{Record: history.HandRecord{HandID: "h2"}})
		if got := noticeKinds(rows(tbl)); got != "saving," || len(notified) != 2 {
			t.Errorf("notices %q, onSaved %v", got, notified)
		}

		stopped, cancel := context.WithCancel(context.Background())
		cancel()
		down := &fakeSaver{fails: 1000}
		tbl.floor.saver = down
		tbl.saveWithRetry(stopped, store.Hand{Record: history.HandRecord{HandID: "h3"}})
		if down.tries != 1 || len(notified) != 2 {
			t.Errorf("once the engine stops: %d tries, onSaved %v; want one try and no onSaved", down.tries, notified)
		}

		slow := &fakeSaver{fails: 8}
		tbl.floor.saver = slow
		tbl.saveWithRetry(context.Background(), store.Hand{Record: history.HandRecord{HandID: "h4"}})
		var waits []string
		for i, asked := range slow.asked[1:] {
			waits = append(waits, asked.Sub(slow.asked[i]).String())
		}
		if got, want := strings.Join(waits, ","), "2s,4s,8s,16s,32s,1m0s,1m0s,1m0s"; got != want {
			t.Errorf("waits between tries %s, want %s", got, want)
		}
	})
}

type scriptedSaver struct {
	during []func() error
	tries  int
}

func (s *scriptedSaver) Save(*store.Hand) error {
	s.tries++
	if s.tries > len(s.during) {
		return errors.New("one try too many")
	}
	return s.during[s.tries-1]()
}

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
			synctest.Test(t, func(t *testing.T) {
				ctx, stop := context.WithCancel(context.Background())
				defer stop()
				if c.stopBefore {
					stop()
				}
				if c.stopWhileWaiting {
					time.AfterFunc(20*time.Millisecond, stop)
				}
				tbl := testTable(t)
				saver, notified := &scriptedSaver{during: c.during(stop)}, 0
				tbl.floor.saver, tbl.floor.onSaved = saver, func(history.HandRecord) { notified++ }
				start := time.Now()
				tbl.saveWithRetry(ctx, store.Hand{Record: history.HandRecord{HandID: "h1"}})
				if took := time.Since(start); saver.tries != len(saver.during) || notified != c.saved || took > firstSaveWait/2 {
					t.Errorf("%d tries, onSaved %d times, took %v; want %d tries, %d and no wait", saver.tries, notified, took, len(saver.during), c.saved)
				}
			})
		})
	}
}

type cancellingSaver struct {
	cancel  context.CancelFunc
	entered chan struct{}
	release chan struct{}
	saved   []string
}

func (s *cancellingSaver) Save(h *store.Hand) error {
	s.cancel()
	close(s.entered)
	<-s.release
	s.saved = append(s.saved, h.Record.HandID)
	return nil
}

func TestStoppingFinishesTheSaveInProgressAndDealsNoMoreHands(t *testing.T) {
	decide := func(client.DecisionRequest, time.Duration) (*client.LLMDecisionResponse, error) {
		r := reply("FOLD", 0)
		return &r, nil
	}
	tables, _ := testTables(tableConfig{5, 10, 100, false})
	tables[0].floor.models = fakeModels{decide: decide}
	tbl := tables[0]
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	saver := &cancellingSaver{cancel: cancel, entered: make(chan struct{}), release: make(chan struct{})}
	notified := 0
	tbl.floor.saver, tbl.floor.onSaved = saver, func(history.HandRecord) { notified++ }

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
		tbl.floor.stopSaves()
		close(waited)
	}()
	select {
	case <-waited:
		t.Fatal("the stop returned while a save was still running")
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

func TestAHandThatEndsAfterTheStopSignalIsNotSaved(t *testing.T) {
	ctx, stop := context.WithCancel(context.Background())
	defer stop()
	decide := func(client.DecisionRequest, time.Duration) (*client.LLMDecisionResponse, error) {
		stop()
		r := reply("FOLD", 0)
		return &r, nil
	}
	tables, _ := testTables(tableConfig{5, 10, 100, false})
	tables[0].floor.models = fakeModels{decide: decide}
	tbl, saver, notified := tables[0], &fakeSaver{}, 0
	tbl.floor.saver, tbl.floor.onSaved = saver, func(history.HandRecord) { notified++ }
	tbl.Run(ctx)
	if saver.tries != 0 || notified != 0 || tbl.gs.HandNumber != 1 || !tbl.gs.IsHandComplete() {
		t.Errorf("%d tries to save, onSaved %d times, hand #%d complete %v; want the hand played to its end and not saved", saver.tries, notified, tbl.gs.HandNumber, tbl.gs.IsHandComplete())
	}
}

func TestNoSaveBeginsOnceTheSavesHaveStopped(t *testing.T) {
	f := &floor{}
	for range 2 {
		if !f.beginSave(context.Background()) {
			t.Fatal("two tables could not save at the same time")
		}
	}
	stopped := make(chan struct{})
	go func() {
		f.stopSaves()
		close(stopped)
	}()
	waitFor(t, "the stop to refuse a new save", func() bool {
		began := f.beginSave(context.Background())
		if began {
			f.endSave()
		}
		return !began
	})
	f.endSave()
	select {
	case <-stopped:
		t.Fatal("the stop did not wait for the second save")
	case <-time.After(50 * time.Millisecond):
	}
	f.endSave()
	<-stopped
	if f.beginSave(context.Background()) {
		t.Error("a save began after the stop")
	}
}

type rpcBody struct {
	Hand         history.HandRecord   `json:"p_hand"`
	Prompts      []history.HandPrompt `json:"p_prompts"`
	SystemPrompt string               `json:"p_system_prompt"`
	Settings     json.RawMessage      `json:"p_settings"`
}

func fakeSupabase(t *testing.T) (store.HandSaver, *[]rpcBody) {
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
	return store.Open(store.Config{SupabaseURL: srv.URL, SupabaseKey: "k"}).Saver, &got
}

var (
	promptA = client.PromptInfo{PromptVersion: "vA", SystemPrompt: "You are an expert.", Provider: "openrouter", Settings: json.RawMessage(`{"temperature":0.7}`)}
	promptB = client.PromptInfo{PromptVersion: "vB", SystemPrompt: "You are a poker player.", Provider: "another", Settings: json.RawMessage(`{"temperature":0.9}`)}
)

func (b rpcBody) promptInfo() client.PromptInfo {
	return client.PromptInfo{PromptVersion: b.Hand.Config.PromptVersion, SystemPrompt: b.SystemPrompt, Provider: b.Hand.Config.Provider, Settings: b.Settings}
}

func decidedWith(infoOf func(req client.DecisionRequest, call int) *client.PromptInfo) decideFunc {
	var mu sync.Mutex
	calls := map[int]int{}
	return func(req client.DecisionRequest, _ time.Duration) (*client.LLMDecisionResponse, error) {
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
	decide := decidedWith(func(_ client.DecisionRequest, call int) *client.PromptInfo {
		return []*client.PromptInfo{nil, &promptA, &promptB}[min(call, 3)-1]
	})
	saver, posts := fakeSupabase(t)
	tables, _ := testTables(tableConfig{5, 10, 100, false})
	tables[0].floor.models = fakeModels{decide: decide}
	tbl := tables[0]
	tbl.floor.saver = saver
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
	decide := decidedWith(func(_ client.DecisionRequest, call int) *client.PromptInfo {
		return []*client.PromptInfo{&promptA, &promptB, nil}[min(call, 3)-1]
	})
	saver, posts := fakeSupabase(t)
	tables, _ := testTables(tableConfig{5, 10, 100, false})
	tables[0].floor.models = fakeModels{decide: decide}
	tbl := tables[0]
	tbl.floor.saver = saver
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
	decide := decidedWith(func(req client.DecisionRequest, _ int) *client.PromptInfo {
		info := infos[req.SmallBlind]
		return &info
	})
	saver, posts := fakeSupabase(t)
	tables, _ := testTables(tableConfig{5, 10, 100, false}, tableConfig{25, 50, 100, false})
	tables[0].floor.models = fakeModels{decide: decide}
	tables[0].floor.saver = saver
	var wg sync.WaitGroup
	for _, tbl := range tables {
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
		tbl.floor.saver, tbl.promptInfo = saver, c.atTable
		saved := 0
		tbl.floor.onSaved = func(history.HandRecord) { saved++ }
		tbl.recorder = newHandRecorder(tbl.gs, tbl.id, "", 0, "", nil)
		tbl.recorder.promptInfo = c.hand
		voided := tbl.saveHand(context.Background())
		var got []client.PromptInfo
		for _, b := range *posts {
			got = append(got, b.promptInfo())
		}
		if voided || !reflect.DeepEqual(got, c.want) || saved != len(c.want) || tbl.floor.hub.seq != 0 {
			t.Errorf("%s: voided %v, sent %+v, onSaved %d times, %d changes on the stream; want %+v and no notice", c.name, voided, got, saved, tbl.floor.hub.seq, c.want)
		}
	}
}
