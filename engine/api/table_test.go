package api

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"github.com/rizzwareengineer/no-LLMit/engine/client"
	"github.com/rizzwareengineer/no-LLMit/engine/game"
	"github.com/rizzwareengineer/no-LLMit/engine/history"
	"io"
	"log"
	"net/http"
	"net/http/httptest"
	"reflect"
	"runtime"
	"slices"

	"strings"
	"sync"
	"testing"
	"testing/synctest"
	"time"
	_ "time/tzdata"
)

func TestThePaceSetAtStartStretchesEveryPause(t *testing.T) {
	if got := newFloor(Config{Pace: 0.2}, nil, nil).paced(time.Second); got != 200*time.Millisecond {
		t.Errorf("a second at pace 0.2 takes %s", got)
	}
}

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
		{time.Date(2027, 3, 13, 22, 0, 0, 0, ny), time.Date(2027, 3, 14, 9, 0, 0, 0, ny)},
		{time.Date(2027, 11, 6, 22, 0, 0, 0, ny), time.Date(2027, 11, 7, 9, 0, 0, 0, ny)},
	}
	for _, c := range cases {
		if got := tbl.nextOpen(c.now); !got.Equal(c.want) {
			t.Errorf("nextOpen(%v) = %v, want %v", c.now, got, c.want)
		}
	}
}

func TestUsageSendsTheMomentsTheTableOpensAndClosesToday(t *testing.T) {
	load := func(name string) *time.Location {
		zone, err := time.LoadLocation(name)
		if err != nil {
			t.Fatal(err)
		}
		return zone
	}
	ny, kolkata := load("America/New_York"), load("Asia/Kolkata")
	for _, c := range []struct {
		name                string
		zone                *time.Location
		openHour, closeHour int
		now, opens, closes  string
	}{
		{"New York in winter", ny, 9, 21, "2026-11-13T15:00:00Z", "2026-11-13T14:00:00Z", "2026-11-14T02:00:00Z"},
		{"New York in summer", ny, 9, 21, "2027-07-01T12:00:00Z", "2027-07-01T13:00:00Z", "2027-07-02T01:00:00Z"},
		{"clocks go forward, asked before", ny, 1, 21, "2027-03-14T05:30:00Z", "2027-03-14T06:00:00Z", "2027-03-15T01:00:00Z"},
		{"clocks go forward, asked after", ny, 1, 21, "2027-03-14T08:00:00Z", "2027-03-14T06:00:00Z", "2027-03-15T01:00:00Z"},
		{"clocks go back, asked before", ny, 1, 21, "2027-11-07T04:30:00Z", "2027-11-07T05:00:00Z", "2027-11-08T02:00:00Z"},
		{"clocks go back, asked after", ny, 1, 21, "2027-11-07T12:00:00Z", "2027-11-07T05:00:00Z", "2027-11-08T02:00:00Z"},
		{"closing at 24", ny, 9, 24, "2026-11-13T15:00:00Z", "2026-11-13T14:00:00Z", "2026-11-14T05:00:00Z"},
		{"closing at 24, clocks go forward, asked before", ny, 0, 24, "2027-03-14T05:30:00Z", "2027-03-14T05:00:00Z", "2027-03-15T04:00:00Z"},
		{"closing at 24, clocks go forward, asked after", ny, 0, 24, "2027-03-14T08:00:00Z", "2027-03-14T05:00:00Z", "2027-03-15T04:00:00Z"},
		{"closing at 24, clocks go back, asked before", ny, 0, 24, "2027-11-07T04:30:00Z", "2027-11-07T04:00:00Z", "2027-11-08T05:00:00Z"},
		{"closing at 24, clocks go back, asked after", ny, 0, 24, "2027-11-07T12:00:00Z", "2027-11-07T04:00:00Z", "2027-11-08T05:00:00Z"},
		{"Kolkata, the day after the UTC date", kolkata, 9, 21, "2026-11-13T20:00:00Z", "2026-11-14T03:30:00Z", "2026-11-14T15:30:00Z"},
		{"just before midnight", ny, 9, 21, "2026-11-14T04:59:59Z", "2026-11-13T14:00:00Z", "2026-11-14T02:00:00Z"},
		{"just after midnight", ny, 9, 21, "2026-11-14T05:00:00Z", "2026-11-14T14:00:00Z", "2026-11-15T02:00:00Z"},
		{"the moment it opens", ny, 9, 21, "2026-11-13T14:00:00Z", "2026-11-13T14:00:00Z", "2026-11-14T02:00:00Z"},
		{"the moment it closes", ny, 9, 21, "2026-11-14T02:00:00Z", "2026-11-13T14:00:00Z", "2026-11-14T02:00:00Z"},
		{"no zone", nil, 9, 21, "2026-11-13T15:00:00Z", "", ""},
	} {
		at := func(s string) time.Time {
			moment, err := time.Parse(time.RFC3339, s)
			if err != nil {
				t.Fatal(err)
			}
			return moment
		}
		tbl := testTable(t)
		tbl.floor.openHour, tbl.floor.closeHour, tbl.floor.hoursZone = c.openHour, c.closeHour, c.zone
		body, err := json.Marshal(tbl.floor.usage(at(c.now)))
		if err != nil {
			t.Fatal(err)
		}
		var got map[string]any
		if err := json.Unmarshal(body, &got); err != nil {
			t.Fatal(err)
		}
		want, open := map[string]any{"opensAt": nil, "closesAt": nil}, true
		if c.opens != "" {
			open = !at(c.now).Before(at(c.opens)) && at(c.now).Before(at(c.closes))
			want["opensAt"], want["closesAt"] = float64(at(c.opens).UnixMilli()), float64(at(c.closes).UnixMilli())
		}
		for field, moment := range want {
			if value, sent := got[field]; value != moment || sent != (moment != nil) {
				t.Errorf("%s: %s is %.0f, want %.0f", c.name, field, value, moment)
			}
		}
		if got["open"] != open {
			t.Errorf("%s: open is %v, want %v", c.name, got["open"], open)
		}
	}
}

func TestTheLineupWaitsForAStartingService(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		want, calls := client.Lineup{Seated: abc, TurnBudget: 7 * time.Second, RequestsPerTurn: 2}, 0
		late := func() (client.Lineup, error) {
			switch calls++; {
			case calls <= 10:
				return client.Lineup{}, errors.New("LLM service not reachable")
			case calls <= 20:
				return client.Lineup{}, nil
			}
			return want, nil
		}
		began := time.Now()
		if got := lineup(fakeModels{seated: late}); !reflect.DeepEqual(got, want) || calls != 21 {
			t.Errorf("got %+v after %d calls", got, calls)
		}
		if took := time.Since(began); took != 20*5*time.Second {
			t.Errorf("21 calls took %v, want 5 s between two", took)
		}
	})
}

type answeredHere struct{ handler http.Handler }

func (a answeredHere) RoundTrip(r *http.Request) (*http.Response, error) {
	w := httptest.NewRecorder()
	a.handler.ServeHTTP(w, r)
	return w.Result(), nil
}

func TestAServiceThatDoesNotSayHowManyRequestsATurnTakesSeatsNobodyAndIsAskedAgain(t *testing.T) {
	for _, old := range []string{`"turn_budget_s":45`, `"turn_budget_s":45,"requests_per_turn":0`, `"turn_budget_s":45,"requests_per_turn":-2`, `"requests_per_turn":2`} {
		missing := "requests_per_turn"
		if !strings.Contains(old, "turn_budget_s") {
			missing = "turn_budget_s"
		}
		func() {
			defer func(network http.RoundTripper, out io.Writer) {
				http.DefaultTransport = network
				log.SetOutput(out)
			}(http.DefaultTransport, log.Writer())
			calls, rules := 0, old
			http.DefaultTransport = answeredHere{http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
				if calls++; calls > 12 {
					rules = `"turn_budget_s":45,"requests_per_turn":2`
				}
				io.WriteString(w, `{"seated":["A","B","C"],`+rules+`}`)
			})}
			var said strings.Builder
			log.SetOutput(&said)
			synctest.Test(t, func(t *testing.T) {
				began := time.Now()
				got := lineup(client.Client{URL: "http://localhost:5001"})
				if took := time.Since(began); got.RequestsPerTurn != 2 || calls != 13 || took != time.Minute {
					t.Errorf("%s: %+v after %d calls in %v, want the lineup of the 13th call after a minute", old, got, calls, took)
				}
			})
			if !strings.Contains(said.String(), "Lineup unavailable after 12 tries") || !strings.Contains(said.String(), missing) {
				t.Errorf("%s: the log says %q, want it to name %s", old, said.String(), missing)
			}
		}()
	}
}

func TestOutage(t *testing.T) {
	failed := client.LLMDecisionResponse{Action: "FOLD", Status: "api_error", Error: "401 Unauthorized"}
	unreachable := client.LLMDecisionResponse{Action: "FOLD", Status: "service_error"}
	miss := client.LLMDecisionResponse{Action: "FOLD", Status: "unparseable", Attempts: []client.Attempt{attempt(1, "dunno", "no_action", "no ACTION line was found", nil)}}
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
	start := []int{1000, 1000, 1000, 7}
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
		if gs.IsStreetDue() {
			gs.AdvanceStreet()
		}
	}
	for gs.IsStreetDue() {
		gs.AdvanceStreet()
	}
	gs.TakeBackHand()
	for i, p := range gs.Players {
		if p.Stack != start[i] || p.Winnings != 0 {
			t.Errorf("%s has %d and winnings %d, want %d and 0 back", p.Name, p.Stack, p.Winnings, start[i])
		}
	}
	if gs.ButtonIdx != 0 {
		t.Errorf("button %d, want 0 back", gs.ButtonIdx)
	}
	if len(gs.Pots) != 0 {
		t.Errorf("pots %+v kept, so seats would show chips the hand no longer gave", gs.Pots)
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
	status := "api_error"
	decide := func(client.DecisionRequest, time.Duration) (*client.LLMDecisionResponse, error) {
		r := reply("FOLD", 0)
		r.Status = status
		return &r, nil
	}
	tbl := testTable(t)
	tbl.floor.models = fakeModels{decide: decide}
	tbl.floor.saver, tbl.floor.dailyCallCap = &fakeSaver{}, 100
	tbl.floor.pace = 1e-6
	var saved []history.HandRecord
	tbl.floor.onSaved = func(h history.HandRecord) { saved = append(saved, h) }
	tbl.gs.Players[1].Stack = 0
	button, number := tbl.gs.ButtonIdx, tbl.gs.HandNumber

	tbl.playHand(context.Background())
	if len(saved) != 0 || tbl.gs.Players[1].Stack != tbl.cfg.startingStack() {
		t.Fatalf("voided hand: %d saved, B has %d", len(saved), tbl.gs.Players[1].Stack)
	}
	if row := shownRow(t, tbl.floor.hub, tbl.cfg.key()); row.State.Winners != nil || row.Notice == nil || row.Notice.Kind != NoticeOutage {
		t.Errorf("the voided hand shows the winners %+v and the notice %+v, want no winner and the outage", row.State.Winners, row.Notice)
	}
	status = "ok"
	tbl.playHand(context.Background())
	if len(saved) != 1 || !saved[0].Seats[1].Rebought || saved[0].ButtonSeat != button || saved[0].HandNumber != number+2 {
		t.Errorf("next hand: saved %+v, want hand %d with B rebought and the button still on seat %d", saved, number+2, button)
	}
	tbl.playHand(context.Background())
	if len(saved) != 2 || saved[1].Seats[1].Rebought {
		t.Errorf("the hand after it: saved %+v, want B no longer marked as rebought", saved)
	}
}

func TestClosedTableWaitsForOpenHours(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		ny, err := time.LoadLocation("America/New_York")
		if err != nil {
			t.Fatal(err)
		}
		tbl := testTable(t)
		tbl.floor.openHour, tbl.floor.closeHour, tbl.floor.hoursZone = 9, 21, ny
		time.Sleep(time.Until(time.Date(2026, 11, 13, 22, 30, 0, 0, ny)))
		rows := watchRows(t, tbl.floor.hub)

		tbl.waitForOpenHours()
		now := time.Now()
		closed := rows(tbl)[0]
		seen, open := *closed.Notice, tbl.floor.usage(closed.at).Open
		if want := "2026-11-14T09:00:00-05:00"; seen.Kind != "closed" || seen.ReopensAt != want || open {
			t.Errorf("while closed: notice %+v, usage open %v; want closed, reopening %s", seen, open, want)
		}
		if opened := time.Date(2026, 11, 14, 9, 0, 0, 0, ny); now.Before(opened) || now.Sub(opened) >= 10*time.Second {
			t.Errorf("waited until %v, want within 10 s after %v", now, opened)
		}
		if got := noticeKinds(rows(tbl)); got != "closed," || tbl.notice.Kind != "" {
			t.Errorf("notices %q, left %+v; want closed then cleared", got, tbl.notice)
		}
	})
}

func TestAllInRunOutDealsAStreetPerPauseAndEndsWithoutAnother(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		decide := func(client.DecisionRequest, time.Duration) (*client.LLMDecisionResponse, error) {
			r := reply("ALL_IN", 0)
			return &r, nil
		}
		tbl := testTable(t)
		tbl.floor.models = fakeModels{decide: decide}
		tbl.floor.saver, tbl.floor.dailyCallCap = &fakeSaver{}, 100
		tbl.floor.pace = 1e-6

		rows := watchRows(t, tbl.floor.hub)
		tbl.playHand(context.Background())
		var streets []string
		for _, r := range rows(tbl) {
			s := r.State
			if !s.RunOut && s.Street != "complete" {
				continue
			}
			street := fmt.Sprintf("%s %d", s.Street, len(s.CommunityCards))
			streets = append(streets, street)
			total := 0
			for i, p := range s.Players {
				if stillIn := s.RunOut && p.Status != "folded"; stillIn != (p.WinChance != nil) {
					t.Errorf("%s: seat %d is %s and shows a chance: %t, want %t", street, i, p.Status, p.WinChance != nil, stillIn)
				}
				if p.WinChance != nil {
					total += *p.WinChance
				}
			}
			if s.RunOut && total != 100 {
				t.Errorf("%s: the chances sum to %d, want 100", street, total)
			}
		}
		if want := []string{"preflop 0", "flop 3", "turn 4", "river 5", "complete 5"}; !reflect.DeepEqual(streets, want) {
			t.Errorf("at each pause and at the end the table showed %q, want %q", streets, want)
		}
	})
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
	f := newFloor(Config{DailyCallCap: 1000, Pace: 1e-6}, fakeModels{}, &fakeSaver{})
	f.lineup = client.Lineup{RequestsPerTurn: 2}
	f.onSaved = func(history.HandRecord) {}
	var out []*Table
	for i, cfg := range cfgs {
		tbl := NewTable(f, cfg, i)
		tbl.seatLineup([]string{"A", "B", "C"})
		out = append(out, tbl)
	}
	return out, f.hub
}

func TestTablesDealAtOnceAndNeverWaitOnEachOther(t *testing.T) {
	release := make(chan struct{})
	decide := func(req client.DecisionRequest, _ time.Duration) (*client.LLMDecisionResponse, error) {
		if req.BigBlind == 100 {
			<-release
		}
		r := reply("FOLD", 0)
		return &r, nil
	}
	tables, h := testTables(tableConfig{1, 2, 100, false}, tableConfig{50, 100, 100, false})
	tables[0].floor.models = fakeModels{decide: decide}
	saved := []chan history.HandRecord{make(chan history.HandRecord, 10), make(chan history.HandRecord, 10)}
	tables[0].floor.onSaved = func(r history.HandRecord) {
		select {
		case saved[slices.IndexFunc(tables, func(tbl *Table) bool { return tbl.id == r.TableID })] <- r:
		default:
		}
	}
	done := make(chan struct{})
	var wg sync.WaitGroup
	for _, tbl := range tables {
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
	for _, tbl := range tables {
		s := shownRow(t, h, tbl.cfg.key())
		if s.State.Stakes.BigBlind != tbl.cfg.BigBlind || s.State.HandNumber < 1 {
			t.Errorf("%s: row %+v", tbl.cfg.key(), s)
		}
	}
}

func TestWithTheDefaultTablesOnlyFiveTenDealsCallsTheModelsAndSaves(t *testing.T) {
	var mu sync.Mutex
	asked := map[int]int{}
	decide := func(req client.DecisionRequest, _ time.Duration) (*client.LLMDecisionResponse, error) {
		mu.Lock()
		asked[req.BigBlind]++
		mu.Unlock()
		r := reply("FOLD", 0)
		return &r, nil
	}
	tables, h := testTables(defaultTables...)
	tables[0].floor.models = fakeModels{decide: decide}
	saved := make(chan string, 64)
	tables[0].floor.onSaved = func(r history.HandRecord) {
		select {
		case saved <- r.TableKey:
		default:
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
	first := h.since(0, true, false)
	raw := plainOf(first)
	at := -1
	for _, c := range defaultTables {
		i := strings.Index(raw, `"`+c.key()+`":{`)
		if i < at {
			t.Errorf("%s missing or out of order in %s", c.key(), raw)
		}
		at = i
	}
	shown := received(t, first)[0].Tables
	for i, c := range defaultTables {
		s, ok := shown[c.key()]
		hands := 0
		for _, hand := range tables[0].floor.saver.(*fakeSaver).saved {
			if strings.HasPrefix(hand, tables[i].id+"-") {
				hands++
			}
		}
		if c.key() == live {
			if !ok || s.Off || s.State.HandNumber < 1 || len(s.State.Players) != 3 || hands == 0 {
				t.Errorf("%s: in the first update %v, off %v, hand #%d, %d seated, %d hands saved; want running, dealing, saving", c.key(), ok, s.Off, s.State.HandNumber, len(s.State.Players), hands)
			}
			continue
		}
		if !ok || !s.Off || s.State.HandNumber != 0 || len(s.State.Players) != 0 || len(tables[i].seated) != 0 || hands != 0 || s.State.Stakes != (StakesPayload{c.SmallBlind, c.BigBlind}) || s.StartingStack != c.startingStack() {
			t.Errorf("%s: in the first update %v, off %v, hand #%d, %d seated, lineup %v, %d hands saved, stakes %+v, starting stack %d; want not running, its stakes, no hand, nobody seated, nothing saved", c.key(), ok, s.Off, s.State.HandNumber, len(s.State.Players), tables[i].seated, hands, s.State.Stakes, s.StartingStack)
		}
	}
}

func TestTablesNeverGoPastTheSharedCap(t *testing.T) {
	for _, made := range []int{2, 1} {
		tables, _ := testTables(defaultTables...)
		tables[0].floor.dailyCallCap = 9
		f := tables[0].floor
		var wg sync.WaitGroup
		var mu sync.Mutex
		turns, over := map[string]int{}, 0
		for _, tbl := range tables {
			wg.Add(1)
			go func() {
				defer wg.Done()
				for {
					if day, ok := f.reserve(tbl.cfg.key()); ok {
						mu.Lock()
						turns[tbl.cfg.key()]++
						mu.Unlock()
						f.settle(day, tbl.cfg.key(), made)
					}
					f.countsMu.Lock()
					if f.calls > f.dailyCallCap || f.calls+f.held > f.dailyCallCap {
						over++
					}
					spent := f.held == 0 && f.calls+f.lineup.RequestsPerTurn > f.dailyCallCap
					f.countsMu.Unlock()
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
		want := map[int]int{2: 4, 1: 8}[made]
		if over > 0 || n != want || f.calls != 8 || f.held != 0 {
			t.Errorf("%d calls a turn: %d turns, %d calls, %d held, past the cap %d times; want %d turns, 8 calls", made, n, f.calls, f.held, over, want)
		}
	}
}

func TestCapStopsAndResumesEveryTable(t *testing.T) {
	for _, day := range []string{"2026-11-14", "2027-03-14", "2027-03-15", "2027-11-07", "2027-11-08"} {
		midnight, err := time.Parse(time.DateOnly, day)
		if err != nil {
			t.Fatal(err)
		}
		synctest.Test(t, func(t *testing.T) {
			tables, _ := testTables(allRunning(defaultTables)...)
			for _, tbl := range tables {
				seat(tbl)
			}
			time.Sleep(time.Until(midnight.Add(-5 * time.Second)))
			f := tables[0].floor
			f.dailyCallCap, f.calls, f.callsDay = 8, 7, utcDay(time.Now())

			seen := watchRows(t, f.hub)
			var wg sync.WaitGroup
			resumed := make([]time.Time, len(tables))
			days := make([]string, len(tables))
			for i, tbl := range tables {
				wg.Add(1)
				go func() { defer wg.Done(); days[i] = tbl.waitForBudget(); resumed[i] = time.Now() }()
			}
			wg.Wait()
			for i, tbl := range tables {
				key := tbl.cfg.key()
				if rows := seen(tbl); noticeKinds(rows) != "cap," || rows[0].Notice.ReopensAt != day+"T00:00:00Z" || days[i] != day {
					t.Errorf("%s: notices %q, the first %+v, budget day %q; want cap reopening at midnight UTC, then cleared", key, noticeKinds(rows), rows[0].Notice, days[i])
				}
				if !resumed[i].Equal(midnight.Add(5 * time.Second)) {
					t.Errorf("%s resumed at %v, want 10 s after it stopped, 5 s into %s, with every other table", key, resumed[i], day)
				}
			}
			if f.calls != 4 || f.held != 4 || f.callsDay != day {
				t.Errorf("%d calls and %d held on %s, want the four turns' 4 and 4 on %s", f.calls, f.held, f.callsDay, day)
			}
			if _, ok := f.reserve(""); ok {
				t.Error("a fifth turn started")
			}
			for i, tbl := range tables {
				f.settle(days[i], tbl.cfg.key(), 2)
			}
			if _, ok := f.reserve(""); f.calls != 8 || ok {
				t.Errorf("%d calls after four retried turns; another turn could start past the cap of 8", f.calls)
			}
		})
	}
}

func TestTheFirstUpdateHasEveryTable(t *testing.T) {
	tables, h := testTables(allRunning(defaultTables)...)
	for _, tbl := range tables {
		tbl.startGame()
	}
	for _, kind := range []NoticeKind{NoticeCap, NoticeOutage, NoticeSaving} {
		tables[1].setNotice(TableNoticePayload{Kind: kind})
	}
	first := h.since(0, true, false)
	raw := plainOf(first)
	at := -1
	for _, c := range defaultTables {
		i := strings.Index(raw, `"`+c.key()+`":{`)
		if i < at {
			t.Errorf("%s out of order in %s", c.key(), raw)
		}
		at = i
	}
	shown := received(t, first)[0].Tables
	for _, c := range defaultTables {
		s := shown[c.key()]
		if s.StartingStack != c.startingStack() || s.State.Stakes != (StakesPayload{c.SmallBlind, c.BigBlind}) || s.State.Players[0].Stack != c.startingStack() {
			t.Errorf("%s: %+v", c.key(), s)
		}
	}
	if got := shown["5-10-200bb"].Notice; got == nil || got.Kind != NoticeSaving {
		t.Errorf("5/10 notice in the first update: %+v, want the latest of three", got)
	}
	if s := shown["1-2-200bb"]; s.Notice != nil || s.State.Players[0].Name != "A" || shown["5-10-200bb"].State.Players[0].Name != "B" {
		t.Errorf("1/2: notice %+v, seats rotated per table: %s then %s", s.Notice, s.State.Players[0].Name, shown["5-10-200bb"].State.Players[0].Name)
	}
	if err := tables[3].dealHand(); err != nil {
		t.Fatal(err)
	}
	if raw := plainOf(h.since(0, true, false)); !strings.Contains(raw, `"buttonCards":[]`) {
		t.Errorf("a table dealing its hand sends no empty button cards list: %s", raw)
	}
}

func seat(tbl *Table) {
	tbl.gs = game.NewGame(game.GameConfig{
		PlayerNames:   tbl.seated,
		StartingStack: tbl.cfg.startingStack(),
		Stakes:        game.Stakes{SmallBlind: tbl.cfg.SmallBlind, BigBlind: tbl.cfg.BigBlind},
	})
}

func TestAFinishedHandSaysWhenTheNextOneIsDealt(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		decide := func(client.DecisionRequest, time.Duration) (*client.LLMDecisionResponse, error) {
			r := reply("FOLD", 0)
			return &r, nil
		}
		tbl := testTable(t)
		tbl.floor.models = fakeModels{decide: decide}
		tbl.floor.pace = 0.1
		tbl.gs = game.NewGame(game.GameConfig{PlayerNames: []string{"A", "B", "C"}, StartingStack: 1000, Stakes: game.Stakes{SmallBlind: 5, BigBlind: 10}})
		if err := tbl.dealHand(); err != nil {
			t.Fatal(err)
		}
		rows := watchRows(t, tbl.floor.hub)
		tbl.playStreets()
		end := time.Now()
		for _, r := range rows(tbl) {
			want := int64(0)
			if r.State.Street == "complete" {
				want = tbl.nextHandAt.UnixMilli()
			}
			if r.State.NextHandAt != want {
				t.Errorf("%s: the next hand is dealt at %d, want %d", r.State.Street, r.State.NextHandAt, want)
			}
		}
		if left := tbl.nextHandAt.Sub(end); left < nextHandDelay/10 || left > (postActionDelay+nextHandDelay)/10 {
			t.Errorf("the next hand is %v away", left)
		}
		tbl.nextHandAt = time.Now()
		tbl.publish()
		if at := shownRow(t, tbl.floor.hub, tbl.cfg.key()).State.NextHandAt; at != 0 {
			t.Errorf("a moment that has passed is sent: %d", at)
		}
	})
}
