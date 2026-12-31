package api

import (
	"cmp"
	"context"
	"errors"
	"fmt"
	"slices"
	"strings"
	"testing"
	"testing/synctest"
	"time"

	"github.com/rizzwareengineer/no-LLMit/engine/client"
	"github.com/rizzwareengineer/no-LLMit/engine/game"
	"github.com/rizzwareengineer/no-LLMit/engine/history"
	"github.com/rizzwareengineer/no-LLMit/engine/store"
)

func newYork(t *testing.T) *time.Location {
	t.Helper()
	zone, err := time.LoadLocation("America/New_York")
	if err != nil {
		t.Fatal(err)
	}
	return zone
}

func shows(row seenRow) string {
	said := row.State.Street
	switch {
	case row.Notice != nil:
		return string(row.Notice.Kind)
	case row.ButtonWinner != nil:
		return "button"
	case len(row.ButtonCards) > 0:
		return fmt.Sprintf("card %d", len(row.ButtonCards))
	case row.Turn == nil:
		return "deal"
	case row.Turn.Move == nil:
		said = "asked"
	case !row.Turn.Applied:
		said = "moved"
	}
	return fmt.Sprintf("%s %d", said, row.Turn.Turn)
}

func TestEveryWaitOfATableLastsAsLongAsItShould(t *testing.T) {
	said := func(action string, amount, letters int) client.LLMDecisionResponse {
		r := reply(action, amount)
		r.Reason = strings.Repeat("x", letters)
		return r
	}
	noReply := client.LLMDecisionResponse{Status: history.StatusAPIError}
	synctest.Test(t, func(t *testing.T) {
		time.Sleep(time.Until(time.Date(2026, 11, 13, 8, 59, 50, 0, newYork(t))))
		ctx, stop := context.WithCancel(t.Context())
		defer stop()
		script := []client.LLMDecisionResponse{
			said("CALL", 0, 0), said("CALL", 0, 300), said("CHECK", 0, 800),
			said("RAISE", 40, 0), said("FOLD", 0, 0), said("FOLD", 0, 0),
			noReply, noReply,
			said("FOLD", 0, 0), said("FOLD", 0, 0),
		}
		decide := func(client.DecisionRequest, time.Duration) (*client.LLMDecisionResponse, error) {
			if len(script) == 9 {
				time.Sleep(4 * time.Second)
			}
			r := script[0]
			if script = script[1:]; len(script) == 0 {
				stop()
			}
			return &r, nil
		}
		f := newFloor(Config{DailyCallCap: 1000, Pace: 0.6, OpenHour: 9, CloseHour: 21, Zone: newYork(t)}, fakeModels{decide: decide}, &fakeSaver{fails: 1})
		f.lineup = client.Lineup{RequestsPerTurn: 2}
		f.onSaved = func(history.HandRecord) {}
		tbl := NewTable(f, tableConfig{5, 10, 100, false}, 0)
		tbl.seatLineup(abc)
		rows := watchRows(t, f.hub)
		tbl.Run(ctx)
		end := time.Now()
		seen := rows(tbl)
		var got []string
		for i, wait := range waitsAfter(seen, end) {
			got = append(got, fmt.Sprintf("%s: %v", shows(seen[i]), wait))
		}
		want := []string{
			"card 1: 1.2s", "card 2: 1.2s", "card 3: 1.2s", "button: 3s",
			"closed: 10s",
			"asked 1: 3s", "moved 1: 3s", "preflop 1: 3s",
			"asked 2: 4s", "moved 2: 4.62s", "preflop 2: 3s",
			"asked 3: 3s", "moved 3: 6s", "flop 3: 3s",
			"asked 4: 3s", "moved 4: 3s", "flop 4: 3s",
			"asked 5: 3s", "moved 5: 3s", "flop 5: 3s",
			"asked 6: 3s", "moved 6: 3s", "complete 6: 3s",
			"saving: 2s", "complete 6: 2.2s",
			"asked 1: 3s", "moved 1: 3s", "preflop 1: 3s",
			"asked 2: 3s", "moved 2: 3s", "complete 2: 3s",
			"outage: 3m0s",
			"asked 1: 3s", "moved 1: 3s", "preflop 1: 3s",
			"asked 2: 3s", "moved 2: 3s", "complete 2: 7.2s",
		}
		if !slices.Equal(got, want) {
			t.Errorf("the table showed\n%s\nwant\n%s", strings.Join(got, "\n"), strings.Join(want, "\n"))
		}
	})
}

func TestAHandThatCannotBeDealtHasItsOwnWait(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		tbl := testTable(t)
		tbl.gs = game.NewGame(game.GameConfig{PlayerNames: abc[:1], StartingStack: 1000, Stakes: game.Stakes{SmallBlind: 5, BigBlind: 10}})
		began := time.Now()
		tbl.playHand(t.Context())
		if took := time.Since(began); took != 5*time.Second {
			t.Errorf("after a hand that could not be dealt the table waited %v, want 5s", took)
		}
	})
}

func TestAHandInProgressAtClosingTimeIsPlayedToItsEndAndTheNextIsDealtInTheMorning(t *testing.T) {
	ny := newYork(t)
	for _, evening := range []time.Time{
		time.Date(2026, 11, 13, 20, 59, 50, 0, ny),
		time.Date(2027, 3, 13, 20, 59, 50, 0, ny),
		time.Date(2027, 11, 6, 20, 59, 50, 0, ny),
	} {
		synctest.Test(t, func(t *testing.T) {
			time.Sleep(time.Until(evening))
			saver := &fakeSaver{}
			tbl := testTable(t)
			tbl.floor.models, tbl.floor.saver, tbl.floor.pace = foldingModels(), saver, 0.6
			tbl.floor.openHour, tbl.floor.closeHour, tbl.floor.hoursZone = 9, 21, ny
			rows := watchRows(t, tbl.floor.hub)
			for range 2 {
				tbl.playHand(t.Context())
			}
			closes := time.Date(evening.Year(), evening.Month(), evening.Day(), 21, 0, 0, 0, ny)
			opens := time.Date(evening.Year(), evening.Month(), evening.Day()+1, 9, 0, 0, 0, ny)
			seen := rows(tbl)
			closed := slices.IndexFunc(seen, func(r seenRow) bool { return r.Notice != nil })
			if closed < 1 || len(saver.saved) != 2 {
				t.Fatalf("%v: the notice is row %d, %d hands saved", evening, closed, len(saver.saved))
			}
			last, notice, next := seen[closed-1], seen[closed], seen[closed+1]
			if last.State.Street != "complete" || last.at.Before(closes) || notice.Notice.Kind != NoticeClosed || notice.Notice.ReopensAt != opens.Format(time.RFC3339) {
				t.Errorf("%v: %s at %v, then %+v; want the hand complete after %v, then closed until %v", evening, last.State.Street, last.at, notice.Notice, closes, opens)
			}
			if late := next.at.Sub(opens); late < 0 || late >= 10*time.Second || next.State.HandNumber != last.State.HandNumber+1 {
				t.Errorf("%v: hand %d is dealt %v after %v, want the next hand within 10 s", evening, next.State.HandNumber, late, opens)
			}
		})
	}
}

func TestTheStopSignalEndsTheEngineAtOnceDuringEveryKindOfWait(t *testing.T) {
	hour := time.Now().UTC().Hour()
	closedNow := Config{Zone: time.UTC, OpenHour: 0, CloseHour: 1}
	if hour < 12 {
		closedNow.OpenHour, closedNow.CloseHour = 22, 23
	}
	unreachable, silent, stuck := foldingModels(), foldingModels(), foldingModels()
	asked, answer := make(chan struct{}, 100), make(chan struct{})
	defer close(answer)
	unreachable.seated = func() (client.Lineup, error) {
		asked <- struct{}{}
		return client.Lineup{}, errors.New("LLM service not reachable")
	}
	silent.decide = func(client.DecisionRequest, time.Duration) (*client.LLMDecisionResponse, error) {
		return &client.LLMDecisionResponse{Status: history.StatusAPIError}, nil
	}
	stuck.decide = func(client.DecisionRequest, time.Duration) (*client.LLMDecisionResponse, error) {
		<-answer
		return nil, errors.New("the engine is gone")
	}
	noticed := func(kind NoticeKind) func(TablePayload) bool {
		return func(row TablePayload) bool { return row.Notice != nil && row.Notice.Kind == kind }
	}
	for name, c := range map[string]struct {
		config Config
		models fakeModels
		fails  int
		until  func(TablePayload) bool
		loader store.HandLoader
	}{
		"for the saved hands": {loader: fakeLoader{
			all: func() ([]history.HandRecord, error) { return nil, nil },
			new: func(time.Time, store.EachHand) error {
				asked <- struct{}{}
				return errors.New("database unavailable")
			},
		}},
		"for the lineup":           {models: unreachable},
		"between two button cards": {config: Config{Pace: 100}, until: func(row TablePayload) bool { return len(row.ButtonCards) == 1 }},
		"for the opening hour":     {config: closedNow, until: noticed(NoticeClosed)},
		"for the next day's calls": {config: Config{DailyCallCap: 1}, until: noticed(NoticeCap)},
		"for a reply":              {models: stuck, until: func(row TablePayload) bool { return row.Turn != nil }},
		"for the models to return": {config: Config{Pace: 0.01}, models: silent, until: noticed(NoticeOutage)},
		"for the next try to save": {fails: 1000, until: noticed(NoticeSaving)},
	} {
		c.config.Tables = []tableConfig{{5, 10, 100, false}}
		c.config.Pace, c.config.DailyCallCap = cmp.Or(c.config.Pace, 1e-6), cmp.Or(c.config.DailyCallCap, 1000)
		if c.models.decide == nil {
			c.models = foldingModels()
		}
		saved := store.Open(store.Config{Dir: t.TempDir()})
		saved.Saver = &fakeSaver{fails: c.fails}
		if c.loader != nil {
			saved.Loader = c.loader
		}
		s := NewServer(c.config, c.models, saved)
		ctx, stop := context.WithCancel(context.Background())
		stopped := make(chan error, 1)
		go func() { stopped <- s.Start(ctx) }()
		if c.until == nil {
			<-asked
		} else {
			waitFor(t, "the wait "+name, func() bool {
				row, ok := received(t, s.floor.hub.since(0, true, false))[0].Tables["5-10-100bb"]
				return ok && c.until(row)
			})
		}
		stop()
		select {
		case err := <-stopped:
			if err != nil {
				t.Errorf("stopped in the wait %s: %v", name, err)
			}
		case <-time.After(time.Second):
			t.Errorf("stopped in the wait %s the engine still runs after a second", name)
		}
	}
}
