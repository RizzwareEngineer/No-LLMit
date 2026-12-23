package api

import (
	"errors"
	"testing"
	"testing/synctest"
	"time"

	"github.com/rizzwareengineer/no-LLMit/engine/client"
)

func TestTheDailyCallCap(t *testing.T) {
	const day, nextDay = "2026-11-13", "2026-11-14"
	onTheDay := func(name string, test func(t *testing.T)) {
		t.Run(name, func(t *testing.T) {
			synctest.Test(t, func(t *testing.T) {
				time.Sleep(time.Until(time.Date(2026, 11, 13, 23, 59, 0, 0, time.UTC)))
				test(t)
			})
		})
	}
	twoCalls := client.Lineup{CallsPerTurn: 2}
	counting := func(dailyCallCap, calls int) *floor {
		return &floor{lineup: twoCalls, dailyCallCap: dailyCallCap, calls: calls, callsDay: day, tableCalls: map[string]int{}}
	}
	starts := func(f *floor) bool {
		_, ok := f.reserve("")
		return ok
	}
	onTheDay("a turn counts its first call and holds one back for a retry", func(t *testing.T) {
		f := &floor{lineup: twoCalls, dailyCallCap: 10}
		if on, ok := f.reserve(""); !ok || f.calls != 1 || f.held != 1 || f.callsDay != day || on != day {
			t.Errorf("%d calls, %d held on %q, reserved on %q; want 1 and 1 on %s", f.calls, f.held, f.callsDay, on, day)
		}
	})
	onTheDay("a turn that did not retry gives its held call back", func(t *testing.T) {
		f := counting(10, 0)
		f.reserve("")
		f.settle(day, "", 1)
		if f.calls != 1 || f.held != 0 {
			t.Errorf("%d calls, %d held; want 1 and 0", f.calls, f.held)
		}
	})
	onTheDay("a turn that retried counts its held call", func(t *testing.T) {
		f := counting(10, 0)
		f.reserve("")
		f.settle(day, "", 2)
		if f.calls != 2 || f.held != 0 {
			t.Errorf("%d calls, %d held; want 2 and 0", f.calls, f.held)
		}
	})
	onTheDay("a turn starts when the cap leaves room for exactly its two calls", func(t *testing.T) {
		if !starts(counting(4, 2)) {
			t.Error("a turn was refused with two calls left under the cap")
		}
	})
	onTheDay("a turn is refused when the cap leaves room for its first call but not its retry", func(t *testing.T) {
		if f := counting(3, 2); starts(f) || f.calls != 2 || f.held != 0 {
			t.Errorf("a turn started with one call left: %d calls, %d held", f.calls, f.held)
		}
	})
	onTheDay("the count starts again at the next UTC day", func(t *testing.T) {
		f := counting(4, 4)
		if starts(f) {
			t.Fatal("a turn started past the cap")
		}
		time.Sleep(time.Minute)
		if !starts(f) || f.calls != 1 || f.held != 1 || f.callsDay != nextDay {
			t.Errorf("new day: %d calls, %d held on %q; want the one turn on %s", f.calls, f.held, f.callsDay, nextDay)
		}
	})
	onTheDay("the new day drops the calls the old day still held", func(t *testing.T) {
		f := counting(4, 0)
		f.reserve("")
		time.Sleep(time.Minute)
		f.reserve("")
		f.settle(day, "", 2)
		if f.calls != 1 || f.held != 1 {
			t.Errorf("%d calls, %d held after the old day's turn settled; want only the new day's turn", f.calls, f.held)
		}
	})
	onTheDay("the cap's day is the UTC day, not the server's local day", func(t *testing.T) {
		local := time.Date(2026, 11, 13, 23, 30, 0, 0, time.FixedZone("UTC-5", -5*3600))
		if got := utcDay(local); got != nextDay {
			t.Errorf("%v is on %q, want the UTC day %s", local, got, nextDay)
		}
		tbl := testTable(t)
		time.Sleep(time.Until(local))
		if got := tbl.waitForBudget(); got != nextDay || tbl.floor.callsDay != nextDay {
			t.Errorf("reserved on %q, counting %q; want the UTC day %s", got, tbl.floor.callsDay, nextDay)
		}
	})
	onTheDay("a cap of zero starts no turn", func(t *testing.T) {
		if starts(&floor{lineup: twoCalls, dailyCallCap: 0}) {
			t.Error("a turn started under a cap of zero")
		}
	})
	onTheDay("a table's count starts again at the next UTC day", func(t *testing.T) {
		tbl := testTable(t)
		tbl.floor.reserve(tbl.cfg.key())
		if c := tbl.Calls().CallsToday; c != 1 {
			t.Fatalf("before midnight: %d calls, want 1", c)
		}
		time.Sleep(2 * time.Minute)
		if c, shared := tbl.Calls().CallsToday, tbl.floor.usage(time.Now()).CallsToday; c != 0 || shared != 0 {
			t.Errorf("after midnight UTC before any turn: %d calls at the table and %d shared, want 0 and 0", c, shared)
		}
		tbl.floor.reserve(tbl.cfg.key())
		if c := tbl.Calls().CallsToday; c != 1 {
			t.Errorf("first turn of the new day: %d calls, want 1", c)
		}
	})
}

func TestATurnWhoseCallToTheModelServiceFailedCountsAsTwoCalls(t *testing.T) {
	decide := func(client.DecisionRequest, time.Duration) (*client.LLMDecisionResponse, error) {
		return nil, errors.New("LLM service returned status 500")
	}
	tbl := testTable(t)
	tbl.floor.models = fakeModels{decide: decide}
	tbl.floor.pace, tbl.floor.dailyCallCap = 1e-6, 100
	if _, err := tbl.dealHand(); err != nil {
		t.Fatal(err)
	}
	day := tbl.waitForBudget()
	before := tbl.floor.calls - 1
	tbl.playTurn(day)
	if got, atTable := tbl.floor.calls-before, tbl.Calls().CallsToday; got != 2 || atTable != 2 || tbl.floor.held != 0 {
		t.Errorf("the day's count is %d higher, %d at the table, %d held; want 2, 2 and 0", got, atTable, tbl.floor.held)
	}
}

func TestAnAnswerWithoutAttemptsCountsAsOneCallAndTheRestStaysSetAsideWhileTheTurnThinks(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		tbl := testTable(t)
		tbl.floor.models = fakeModels{decide: func(client.DecisionRequest, time.Duration) (*client.LLMDecisionResponse, error) {
			return &client.LLMDecisionResponse{}, nil
		}}
		tbl.floor.pace, tbl.floor.lineup.CallsPerTurn, tbl.floor.dailyCallCap = 1, 5, 100
		if _, err := tbl.dealHand(); err != nil {
			t.Fatal(err)
		}
		day := tbl.waitForBudget()
		go tbl.playTurn(day)
		time.Sleep(tbl.floor.paced(thinkingDuration) - time.Millisecond)
		synctest.Wait()
		if f := tbl.floor; f.calls != 1 || f.held != 4 {
			t.Errorf("while the turn thinks: %d calls, %d held; want 1 and 4", f.calls, f.held)
		}
		time.Sleep(time.Minute)
		synctest.Wait()
		if f := tbl.floor; f.calls != 1 || f.held != 0 {
			t.Errorf("after the turn: %d calls, %d held; want 1 and 0", f.calls, f.held)
		}
	})
}

func TestNoTurnStartsThatCouldGoOverTheDailyLimitHoweverManyCallsATurnTakes(t *testing.T) {
	const limit = 23
	for _, most := range []int{1, 2, 5} {
		for made := 0; made <= most; made++ {
			synctest.Test(t, func(t *testing.T) {
				decide := func(client.DecisionRequest, time.Duration) (*client.LLMDecisionResponse, error) {
					if made == 0 {
						return nil, errors.New("cut off by the time limit")
					}
					r := withAttempts(reply("FOLD", 0), make([]client.Attempt, made)...)
					return &r, nil
				}
				tbl := testTable(t)
				tbl.floor.models = fakeModels{decide: decide}
				tbl.floor.lineup.CallsPerTurn, tbl.floor.dailyCallCap = most, limit
				counted := made
				if made == 0 {
					counted = most
				}
				spent := 0
				for spent+most <= limit {
					began := time.Now()
					day := tbl.waitForBudget()
					if waited := time.Since(began); waited > 0 {
						t.Fatalf("%d calls a turn: with %d of %d calls spent the table waited %v", most, spent, limit, waited)
					}
					if shown := tbl.Calls().CallsToday; shown != spent+1 {
						t.Errorf("%d calls a turn: during a turn after %d calls the count says %d", most, spent, shown)
					}
					if _, err := tbl.dealHand(); err != nil {
						t.Fatal(err)
					}
					tbl.playTurn(day)
					spent += counted
					if shown := tbl.floor.usage(time.Now()).CallsToday; shown != spent {
						t.Errorf("%d calls a turn, %d counted each: the count says %d, want %d", most, counted, shown, spent)
					}
				}
				before := time.Now()
				if day := tbl.waitForBudget(); day != utcDay(before.Add(24*time.Hour)) {
					t.Errorf("%d calls a turn: with %d of %d calls spent a turn started on %s", most, spent, limit, day)
				}
			})
		}
	}
}
