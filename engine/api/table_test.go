package api

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"github.com/rizzwareengineer/no-LLMit/engine/client"
	"github.com/rizzwareengineer/no-LLMit/engine/game"
	"github.com/rizzwareengineer/no-LLMit/engine/history"
	"reflect"
	"runtime"

	"strings"
	"sync"
	"testing"
	"time"
	_ "time/tzdata"
)

func TestNextOpen(t *testing.T) {
	ny, err := time.LoadLocation("America/New_York")
	if err != nil {
		t.Fatal(err)
	}
	tbl := &floor{openHour: 9, closeHour: 21, hoursZone: ny}
	cases := []struct{ now, want time.Time }{
		{time.Date(2026, 11, 3, 22, 0, 0, 0, ny), time.Date(2026, 11, 4, 9, 0, 0, 0, ny)},
		{time.Date(2026, 11, 3, 6, 30, 0, 0, ny), time.Date(2026, 11, 3, 9, 0, 0, 0, ny)},
		{time.Date(2026, 11, 3, 9, 0, 0, 0, ny), time.Date(2026, 11, 4, 9, 0, 0, 0, ny)},
	}
	for _, c := range cases {
		if got := tbl.nextOpen(c.now); !got.Equal(c.want) {
			t.Errorf("nextOpen(%v) = %v, want %v", c.now, got, c.want)
		}
	}
}

func TestSeatedPlayersWaitsForAStartingService(t *testing.T) {
	want, calls := []string{"A", "B", "C"}, 0
	late := func() ([]string, error) {
		switch calls++; {
		case calls <= 10:
			return nil, errors.New("LLM service not reachable")
		case calls <= 20:
			return nil, nil
		}
		return want, nil
	}
	if got := seatedPlayers(late, 0); !reflect.DeepEqual(got, want) || calls != 21 {
		t.Errorf("got %v after %d calls", got, calls)
	}
}

func TestOutage(t *testing.T) {
	failed := client.LLMDecisionResponse{Action: "FOLD", Status: "api_error", Error: "401 Unauthorized"}
	unreachable := client.LLMDecisionResponse{Action: "FOLD", Status: "service_error"}
	miss := client.LLMDecisionResponse{Action: "FOLD", Status: "unparseable", Raw: "dunno"}
	for _, c := range []struct {
		name   string
		script replies
		want   bool
	}{
		{"every call failed at the provider", replies{failed, failed}, true},
		{"the LLM service was unreachable", replies{unreachable, failed}, true},
		{"one model answered", replies{reply("FOLD", 0), failed}, false},
		{"the models' own misses", replies{miss, miss}, false},
		{"misses and failures, no answer", replies{miss, failed}, true},
	} {
		r, _ := playTable(t, []string{"A", "B", "C"}, nil, nil, nil, c.script)
		if got := outage(r); got != c.want {
			t.Errorf("%s: outage %v, want %v (statuses %v)", c.name, got, c.want, statuses(r))
		}
	}
}

func statuses(r history.HandRecord) []string {
	var out []string
	for _, a := range r.Actions {
		out = append(out, a.Status)
	}
	return out
}

func TestVoidedHandRestoresStacksAndButton(t *testing.T) {
	gs := game.NewGame(game.GameConfig{PlayerNames: []string{"A", "B", "C", "D"}, StartingStack: 1000, Stakes: game.Stakes{SmallBlind: 5, BigBlind: 10}})
	gs.ButtonIdx = 0
	gs.Players[3].Stack = 7
	start := startOf(gs)
	if err := gs.StartHand(); err != nil {
		t.Fatal(err)
	}
	for !gs.IsHandComplete() && gs.IsWaitingForAction() {
		typ := game.ActionFold
		if gs.CurrentPlayerIdx == 3 {
			typ = game.ActionAllIn
		}
		if err := gs.ProcessAction(game.Action{Type: typ, PlayerIdx: gs.CurrentPlayerIdx}); err != nil {
			t.Fatal(err)
		}
		if gs.NeedToAdvanceStreet() {
			gs.AdvanceStreet()
		}
	}
	for gs.NeedToAdvanceStreet() {
		gs.AdvanceStreet()
	}
	start.restore(gs)
	for i, p := range gs.Players {
		if p.Stack != start.stacks[i] || p.Winnings != 0 {
			t.Errorf("%s has %d and winnings %d, want %d and 0 back", p.Name, p.Stack, p.Winnings, start.stacks[i])
		}
	}
	if gs.ButtonIdx != 0 {
		t.Errorf("button %d, want 0 back", gs.ButtonIdx)
	}
	if len(gs.Winners) != 0 {
		t.Errorf("winners %+v kept, so seats would show chips the hand no longer gave", gs.Winners)
	}
	shown := ConvertGameState(gs)
	if shown.Pot != 0 || len(shown.CommunityCards) != 0 || shown.Street != "complete" {
		t.Errorf("pot %d, board %v, street %s after the void", shown.Pot, shown.CommunityCards, shown.Street)
	}
	for _, p := range shown.Players {
		if len(p.HoleCards) != 0 || p.CurrentBet != 0 || p.LastAction != "" || p.Status != "active" {
			t.Errorf("%s shows %v, bet %d, %q, %s after the void", p.Name, p.HoleCards, p.CurrentBet, p.LastAction, p.Status)
		}
	}
}

func TestRebuyInAVoidedHandIsFlaggedOnTheNextHand(t *testing.T) {
	defer func(old func(client.DecisionRequest, time.Duration) (*client.LLMDecisionResponse, error)) {
		askLLM = old
	}(askLLM)
	status := "api_error"
	askLLM = func(client.DecisionRequest, time.Duration) (*client.LLMDecisionResponse, error) {
		r := reply("FOLD", 0)
		r.Status = status
		return &r, nil
	}
	tbl := testTable(t)
	tbl.saver, tbl.dailyCallCap = &fakeSaver{}, 100
	tbl.setPace(1e-6)
	var saved []history.HandRecord
	tbl.onSaved = func(h history.HandRecord) { saved = append(saved, h) }
	tbl.gs.Players[1].Stack = 0

	tbl.playHand(context.Background())
	if len(saved) != 0 || tbl.gs.Players[1].Stack != tbl.cfg.startingStack() {
		t.Fatalf("voided hand: %d saved, B has %d", len(saved), tbl.gs.Players[1].Stack)
	}
	var last string
	for _, f := range tbl.hub.since(0, false).frames {
		for _, m := range parseFrames(t, f) {
			if m.Type == MsgGameState {
				last = string(m.Payload)
			}
		}
	}
	if strings.Contains(last, `"winners"`) {
		t.Errorf("the voided hand's last game_state still names winners: %s", last)
	}
	status = "ok"
	tbl.playHand(context.Background())
	if len(saved) != 1 || !saved[0].Seats[1].Rebought {
		t.Errorf("next hand: %d saved, seats %+v", len(saved), saved)
	}
}

func fakeClock(tbl *Table, at time.Time) *time.Time {
	now := at
	tbl.now = func() time.Time { return now }
	tbl.pause = func(d time.Duration) { now = now.Add(d) }
	return &now
}

func TestClosedTableWaitsForOpenHours(t *testing.T) {
	ny, err := time.LoadLocation("America/New_York")
	if err != nil {
		t.Fatal(err)
	}
	tbl := testTable(t)
	tbl.openHour, tbl.closeHour, tbl.hoursZone = 9, 21, ny
	now := fakeClock(tbl, time.Date(2026, 11, 13, 22, 30, 0, 0, ny))
	var seen TableNoticePayload
	var open bool
	pause := tbl.pause
	tbl.pause = func(d time.Duration) {
		if seen.Kind == "" {
			seen, open = tbl.notice, tbl.Usage().Open
		}
		pause(d)
	}

	tbl.waitForOpenHours()
	if want := "2026-11-14T09:00:00-05:00"; seen.Kind != "closed" || seen.ReopensAt != want || open {
		t.Errorf("while closed: notice %+v, usage open %v; want closed, reopening %s", seen, open, want)
	}
	if opened := time.Date(2026, 11, 14, 9, 0, 0, 0, ny); now.Before(opened) || now.Sub(opened) >= 10*time.Second {
		t.Errorf("waited until %v, want within 10 s after %v", *now, opened)
	}
	if got := noticeKinds(tbl.hub); !reflect.DeepEqual(got, []string{"closed", ""}) || tbl.notice.Kind != "" {
		t.Errorf("notices %q, left %+v; want closed then cleared", got, tbl.notice)
	}
}

func TestAllInRunOutDealsAStreetPerPause(t *testing.T) {
	defer func(old func(client.DecisionRequest, time.Duration) (*client.LLMDecisionResponse, error)) {
		askLLM = old
	}(askLLM)
	askLLM = func(client.DecisionRequest, time.Duration) (*client.LLMDecisionResponse, error) {
		r := reply("ALL_IN", 0)
		return &r, nil
	}
	tbl := testTable(t)
	tbl.saver, tbl.dailyCallCap = &fakeSaver{}, 100
	tbl.setPace(1e-6)

	tbl.playHand(context.Background())
	var streets []string
	chances := map[string][]int{}
	for _, f := range tbl.hub.since(0, false).frames {
		for _, m := range parseFrames(t, f) {
			var s struct {
				Street         string
				CommunityCards []string
				Players        []struct{ WinChance *int }
			}
			if m.Type != MsgGameState || json.Unmarshal(m.Payload, &s) != nil {
				continue
			}
			street := fmt.Sprintf("%s %d", s.Street, len(s.CommunityCards))
			var shown []int
			for _, p := range s.Players {
				if p.WinChance != nil {
					shown = append(shown, *p.WinChance)
				}
			}
			if shown != nil {
				street += " chances"
				chances[street] = shown
			}
			if len(streets) == 0 || streets[len(streets)-1] != street {
				streets = append(streets, street)
			}
		}
	}
	if want := []string{"preflop 0", "preflop 0 chances", "flop 3", "flop 3 chances", "turn 4", "turn 4 chances", "river 5", "river 5 chances", "complete 5"}; !reflect.DeepEqual(streets, want) {
		t.Errorf("game_states went %q, want %q", streets, want)
	}
	for street, c := range chances {
		total := 0
		for _, n := range c {
			total += n
		}
		if len(c) < 2 || total != 100 {
			t.Errorf("%s: chances %v, want the seats still in summing to 100", street, c)
		}
	}
}

func TestParseTables(t *testing.T) {
	got, err := parseTables("50/100:100, 1/2:100,5/10:200")
	if want := []tableConfig{{50, 100, 100, false}, {1, 2, 100, false}, {5, 10, 200, false}}; err != nil || !reflect.DeepEqual(got, want) {
		t.Errorf("got %v, %v; want %v", got, err, want)
	}
	if k, s := got[0].key(), got[0].startingStack(); k != "50-100-100bb" || s != 10000 {
		t.Errorf("key %q, starting stack %d", k, s)
	}
	for _, bad := range []string{"", "5/10", "5/10:200,", "10/5:100", "0/0:100", "5/10:0", "5/10:200bb", "5-10:200", "5/10:200,5/10:200", "10/10:100", "-1/2:100", "5/10:200000000", "5/10:9999999999", "1/2:100, 1 / 2:100"} {
		if _, err := parseTables(bad); err == nil {
			t.Errorf("%q parsed", bad)
		}
	}
	if got, err := parseTables(" 1 / 2 : 100 ,\t5/10:200 "); err != nil || !reflect.DeepEqual(got, []tableConfig{{1, 2, 100, false}, {5, 10, 200, false}}) {
		t.Errorf("spaces: got %v, %v", got, err)
	}
	if want := []string{"1-2-200bb", "5-10-200bb", "25-50-200bb", "100-200-200bb"}; !reflect.DeepEqual(keys(defaultTables), want) {
		t.Errorf("default tables %v", keys(defaultTables))
	}
}

func keys(cs []tableConfig) []string {
	var out []string
	for _, c := range cs {
		out = append(out, c.key())
	}
	return out
}

func allRunning(cfgs []tableConfig) []tableConfig {
	out := append([]tableConfig{}, cfgs...)
	for i := range out {
		out[i].Off = false
	}
	return out
}

func testTables(cfgs ...tableConfig) ([]*Table, *hub) {
	h, f := newHubFor(len(cfgs)), &floor{dailyCallCap: 1000}
	f.setPace(1e-6)
	var out []*Table
	for i, cfg := range cfgs {
		tbl := NewTable(h, f, cfg, i, &fakeSaver{}, nil)
		tbl.seatLineup([]string{"A", "B", "C"})
		fakeClock(tbl, time.Date(2026, 11, 13, 12, 0, 0, 0, time.UTC))
		out = append(out, tbl)
	}
	return out, h
}

func TestTablesDealAtOnceAndNeverWaitOnEachOther(t *testing.T) {
	defer func(old func(client.DecisionRequest, time.Duration) (*client.LLMDecisionResponse, error)) {
		askLLM = old
	}(askLLM)
	release := make(chan struct{})
	askLLM = func(req client.DecisionRequest, _ time.Duration) (*client.LLMDecisionResponse, error) {
		if req.BigBlind == 100 {
			<-release
		}
		r := reply("FOLD", 0)
		return &r, nil
	}
	tables, h := testTables(tableConfig{1, 2, 100, false}, tableConfig{50, 100, 100, false})
	saved := make([]chan history.HandRecord, 2)
	done := make(chan struct{})
	var wg sync.WaitGroup
	for i, tbl := range tables {
		saved[i] = make(chan history.HandRecord, 10)
		tbl.onSaved = func(r history.HandRecord) {
			select {
			case saved[i] <- r:
			default:
			}
		}
		wg.Add(1)
		go func() {
			defer wg.Done()
			tbl.startGame()
			for {
				select {
				case <-done:
					return
				default:
					tbl.playHand(context.Background())
				}
			}
		}()
	}
	defer wg.Wait()
	defer close(done)
	var once sync.Once
	free := func() { once.Do(func() { close(release) }) }
	defer free()
	for n := 1; n <= 2; n++ {
		select {
		case r := <-saved[0]:
			if r.TableKey != "1-2-100bb" || r.Config.BigBlind != 2 || r.HandNumber != n || n == 1 && r.Seats[0].StackStart != 200 {
				t.Errorf("1/2 hand %d: key %q, blinds %d/%d, hand #%d", n, r.TableKey, r.Config.SmallBlind, r.Config.BigBlind, r.HandNumber)
			}
		case <-time.After(5 * time.Second):
			t.Fatal("the 1/2 table waited on the other table's model call")
		}
	}
	free()
	r := <-saved[1]
	if r.TableKey != "50-100-100bb" || r.Config.BigBlind != 100 || r.TableID == tables[0].id {
		t.Errorf("50/100 hand: key %q, big blind %d, session %s", r.TableKey, r.Config.BigBlind, r.TableID)
	}
	snap := h.since(0, true)
	for _, tbl := range tables {
		s := snap.tables[tbl.cfg.key()]
		if s == nil || s.State.Stakes.BigBlind != tbl.cfg.BigBlind || s.State.HandNumber < 1 {
			t.Errorf("%s: snapshot %+v", tbl.cfg.key(), s)
		}
	}
}

func TestWithTheDefaultTablesOnlyFiveTenDealsCallsTheModelsAndSaves(t *testing.T) {
	defer func(old func(client.DecisionRequest, time.Duration) (*client.LLMDecisionResponse, error)) {
		askLLM = old
	}(askLLM)
	var mu sync.Mutex
	asked := map[int]int{}
	askLLM = func(req client.DecisionRequest, _ time.Duration) (*client.LLMDecisionResponse, error) {
		mu.Lock()
		asked[req.BigBlind]++
		mu.Unlock()
		r := reply("FOLD", 0)
		return &r, nil
	}
	tables, h := testTables(defaultTables...)
	saved := make(chan string, 64)
	for _, tbl := range tables {
		tbl.onSaved = func(r history.HandRecord) {
			select {
			case saved <- r.TableKey:
			default:
			}
		}
	}
	ctx, cancel := context.WithCancel(context.Background())
	var wg sync.WaitGroup
	for _, tbl := range tables {
		wg.Add(1)
		go func() { defer wg.Done(); tbl.Run(ctx) }()
	}
	for n := 0; n < 3; n++ {
		select {
		case <-saved:
		case <-time.After(5 * time.Second):
			cancel()
			wg.Wait()
			t.Fatalf("%d hands saved in 5 s, want 3 from 5/10", n)
		}
	}
	cancel()
	wg.Wait()

	const live = "5-10-200bb"
	if f := tables[0].floor; len(f.tableCalls) != 1 || f.tableCalls[live] == 0 {
		t.Errorf("calls counted per table %v, want only %s", f.tableCalls, live)
	}
	if len(asked) != 1 || asked[10] == 0 {
		t.Errorf("model calls by big blind %v, want only 5/10's", asked)
	}
	b, err := h.since(0, true).snapshotFrame()
	if err != nil {
		t.Fatal(err)
	}
	raw := string(b)
	at := -1
	for _, c := range defaultTables {
		i := strings.Index(raw, `"`+c.key()+`":{`)
		if i < at {
			t.Errorf("%s missing or out of order in %s", c.key(), raw)
		}
		at = i
	}
	var snap struct {
		Tables map[string]struct {
			Off           bool `json:"off"`
			StartingStack int  `json:"startingStack"`
			State         struct {
				HandNumber int               `json:"handNumber"`
				Players    []json.RawMessage `json:"players"`
				Stakes     StakesPayload     `json:"stakes"`
			} `json:"state"`
		}
	}
	if err := json.Unmarshal(parseFrames(t, b)[0].Payload, &snap); err != nil {
		t.Fatal(err)
	}
	for i, c := range defaultTables {
		s, ok := snap.Tables[c.key()]
		hands := len(tables[i].saver.(*fakeSaver).saved)
		if c.key() == live {
			if !ok || s.Off || s.State.HandNumber < 1 || len(s.State.Players) != 3 || hands == 0 {
				t.Errorf("%s: in the snapshot %v, off %v, hand #%d, %d seated, %d hands saved; want running, dealing, saving", c.key(), ok, s.Off, s.State.HandNumber, len(s.State.Players), hands)
			}
			continue
		}
		if !ok || !s.Off || s.State.HandNumber != 0 || len(s.State.Players) != 0 || len(tables[i].seated) != 0 || hands != 0 || s.State.Stakes != (StakesPayload{c.SmallBlind, c.BigBlind}) || s.StartingStack != c.startingStack() {
			t.Errorf("%s: in the snapshot %v, off %v, hand #%d, %d seated, lineup %v, %d hands saved, stakes %+v, starting stack %d; want not running, its stakes, no hand, nobody seated, nothing saved", c.key(), ok, s.Off, s.State.HandNumber, len(s.State.Players), tables[i].seated, hands, s.State.Stakes, s.StartingStack)
		}
	}
}

type sharedClock struct {
	mu      sync.Mutex
	turned  *sync.Cond
	at      time.Time
	active  int
	paused  int
	step    time.Duration
	moments int
}

func (c *sharedClock) now() time.Time {
	c.mu.Lock()
	defer c.mu.Unlock()
	return c.at
}

func (c *sharedClock) pause(d time.Duration) {
	c.mu.Lock()
	defer c.mu.Unlock()
	moment := c.moments
	c.paused++
	c.step = max(c.step, d)
	c.moveIfAllPaused()
	for moment == c.moments {
		c.turned.Wait()
	}
}

func (c *sharedClock) leave() {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.active--
	c.moveIfAllPaused()
}

func (c *sharedClock) moveIfAllPaused() {
	if c.paused > 0 && c.paused == c.active {
		c.at, c.paused, c.step = c.at.Add(c.step), 0, 0
		c.moments++
		c.turned.Broadcast()
	}
}

func onClock(tables []*Table, at time.Time) *sharedClock {
	c := &sharedClock{at: at, active: len(tables)}
	c.turned = sync.NewCond(&c.mu)
	for _, tbl := range tables {
		tbl.now, tbl.pause = c.now, c.pause
	}
	return c
}

func tableNotices(t *testing.T, h *hub, key string) []TableNoticePayload {
	var notices []TableNoticePayload
	for _, f := range h.since(0, false).frames {
		for _, m := range parseFrames(t, f) {
			var n TableNoticePayload
			if m.Table == key && m.Type == MsgTableNotice && json.Unmarshal(m.Payload, &n) == nil {
				notices = append(notices, n)
			}
		}
	}
	return notices
}

func TestTablesNeverGoPastTheSharedCap(t *testing.T) {
	for _, retried := range []bool{true, false} {
		tables, _ := testTables(defaultTables...)
		tables[0].dailyCallCap = 9
		f := tables[0].floor
		var wg sync.WaitGroup
		var mu sync.Mutex
		turns, over := map[string]int{}, 0
		for _, tbl := range tables {
			wg.Add(1)
			go func() {
				defer wg.Done()
				for {
					if tbl.reserve("2026-11-13") {
						mu.Lock()
						turns[tbl.cfg.key()]++
						mu.Unlock()
						tbl.settle("2026-11-13", retried)
					}
					f.mu.Lock()
					if f.calls > f.dailyCallCap || f.calls+f.held > f.dailyCallCap {
						over++
					}
					spent := f.held == 0 && f.calls+callsPerTurn > f.dailyCallCap
					f.mu.Unlock()
					if spent {
						return
					}
					runtime.Gosched()
				}
			}()
		}
		wg.Wait()
		n := 0
		for _, c := range turns {
			n += c
		}
		want := map[bool]int{true: 4, false: 8}[retried]
		if over > 0 || n != want || f.calls != 8 || f.held != 0 {
			t.Errorf("retried %v: %d turns, %d calls, %d held, past the cap %d times; want %d turns, 8 calls", retried, n, f.calls, f.held, over, want)
		}
	}
}

func TestCapStopsAndResumesEveryTable(t *testing.T) {
	tables, h := testTables(allRunning(defaultTables)...)
	for _, tbl := range tables {
		seat(tbl)
	}
	clock := onClock(tables, time.Date(2026, 11, 13, 23, 59, 0, 0, time.UTC))
	f := tables[0].floor
	f.dailyCallCap, f.calls, f.callsDay = 8, 7, "2026-11-13"

	var wg sync.WaitGroup
	resumed := make([]time.Time, len(tables))
	days := make([]string, len(tables))
	for i, tbl := range tables {
		wg.Add(1)
		go func() { defer wg.Done(); days[i] = tbl.waitForBudget(); resumed[i] = tbl.now(); clock.leave() }()
	}
	wg.Wait()
	midnight := time.Date(2026, 11, 14, 0, 0, 0, 0, time.UTC)
	for i, tbl := range tables {
		key := tbl.cfg.key()
		if got := tableNotices(t, h, key); len(got) != 2 || got[0].Kind != "cap" || got[0].ReopensAt != "2026-11-14T00:00:00Z" || got[1].Kind != "" {
			t.Errorf("%s: notices %+v, want cap reopening at midnight UTC, then cleared", key, got)
		}
		if snap := h.since(0, true).tables[key]; snap == nil || snap.Notice != nil || days[i] != "2026-11-14" {
			t.Errorf("%s: snapshot notice %+v, budget day %q", key, snap.Notice, days[i])
		}
		if !resumed[i].Equal(midnight) {
			t.Errorf("%s resumed at %v, want at the first poll after midnight, %v, with every other table", key, resumed[i], midnight)
		}
	}
	if f.calls != 4 || f.held != 4 || f.callsDay != "2026-11-14" {
		t.Errorf("%d calls and %d held on %s, want the four turns' 4 and 4 on 2026-11-14", f.calls, f.held, f.callsDay)
	}
	for i, tbl := range tables {
		tbl.settle(days[i], true)
	}
	if f.calls != 8 || f.reserve("2026-11-14", "") {
		t.Errorf("%d calls after four retried turns; another turn could start past the cap of 8", f.calls)
	}
}

func TestSnapshotHasEveryTable(t *testing.T) {
	tables, h := testTables(allRunning(defaultTables)...)
	for _, tbl := range tables {
		tbl.startGame()
	}
	for n := 1; n <= 3; n++ {
		b := []byte(fmt.Sprintf(`{"hands":%d,"models":[]}`, n))
		h.publish("5-10-200bb", nil, b, ServerMessage{Type: MsgTableStats, Payload: json.RawMessage(b)})
	}
	b, err := h.since(0, true).snapshotFrame()
	if err != nil {
		t.Fatal(err)
	}
	raw := string(b)
	at := -1
	for _, c := range defaultTables {
		i := strings.Index(raw, `"`+c.key()+`":{`)
		if i < at {
			t.Errorf("%s out of order in %s", c.key(), raw)
		}
		at = i
	}
	var snap struct{ Tables map[string]tableSnap }
	json.Unmarshal(parseFrames(t, b)[0].Payload, &snap)
	for _, c := range defaultTables {
		s := snap.Tables[c.key()]
		if s.StartingStack != c.startingStack() || s.State.Stakes != (StakesPayload{c.SmallBlind, c.BigBlind}) || s.State.Players[0].Stack != c.startingStack() {
			t.Errorf("%s: %+v", c.key(), s)
		}
	}
	if got := string(snap.Tables["5-10-200bb"].Stats); got != `{"hands":3,"models":[]}` {
		t.Errorf("5/10 table_stats in the snapshot: %s, want the latest of three", got)
	}
	if s := snap.Tables["1-2-200bb"]; s.Stats != nil || s.State.Players[0].Name != "A" || snap.Tables["5-10-200bb"].State.Players[0].Name != "B" {
		t.Errorf("1/2: stats %s, seats rotated per table: %s then %s", s.Stats, s.State.Players[0].Name, snap.Tables["5-10-200bb"].State.Players[0].Name)
	}
	if _, err := tables[3].dealHand(); err != nil {
		t.Fatal(err)
	}
	if b, _ := h.since(0, true).snapshotFrame(); !strings.Contains(string(b), `"buttonCards":[]`) {
		t.Errorf("a table dealing its hand sends no empty button cards list: %s", b)
	}
}

func seat(tbl *Table) {
	tbl.gs = game.NewGame(game.GameConfig{
		PlayerNames:   tbl.seated,
		StartingStack: tbl.cfg.startingStack(),
		Stakes:        game.Stakes{SmallBlind: tbl.cfg.SmallBlind, BigBlind: tbl.cfg.BigBlind},
	})
}

func TestStreamAwayForOneTablesRingResumesByReplayWithEveryTablePublishing(t *testing.T) {
	tables, h := testTables(allRunning(defaultTables)...)
	for _, tbl := range tables {
		tbl.startGame()
	}
	last := h.since(0, true).seq
	for range ringSize {
		for _, tbl := range tables {
			tbl.mu.Lock()
			tbl.publish(ServerMessage{Type: MsgGameState})
			tbl.mu.Unlock()
		}
	}
	v := h.since(last, false)
	if v.snap {
		t.Fatalf("%d frames behind (%d tables x %d): a snapshot, want the frames replayed", v.seq-last, len(tables), ringSize)
	}
	if want := int(v.seq - last); len(v.frames) != want || want != len(tables)*ringSize {
		t.Fatalf("replayed %d frames, want %d (%d tables x %d)", len(v.frames), want, len(tables), ringSize)
	}
	next, perTable := last+1, map[string]int{}
	for _, f := range v.frames {
		var m struct {
			Seq   uint64 `json:"seq"`
			Table string `json:"table"`
		}
		if err := json.Unmarshal(bytes.TrimSuffix(bytes.TrimPrefix(f, []byte("data: ")), []byte("\n\n")), &m); err != nil {
			t.Fatal(err)
		}
		if m.Seq != next {
			t.Fatalf("frame seq %d, want %d: a frame lost or out of order", m.Seq, next)
		}
		next++
		perTable[m.Table]++
	}
	for _, tbl := range tables {
		if n := perTable[tbl.cfg.key()]; n != ringSize {
			t.Errorf("%s: %d frames replayed, want %d", tbl.cfg.key(), n, ringSize)
		}
	}
	tables[0].mu.Lock()
	tables[0].publish(ServerMessage{Type: MsgGameState})
	tables[0].mu.Unlock()
	if v := h.since(last, false); !v.snap {
		t.Fatalf("%d frames behind a ring of %d: no snapshot", v.seq-last, len(h.ring))
	}
}
