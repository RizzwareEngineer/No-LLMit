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
	t.Run("a turn counts its first call and holds one back for a retry", func(t *testing.T) {
		f := &floor{dailyCallCap: 10}
		if !f.reserve(day, "") || f.calls != 1 || f.held != 1 || f.callsDay != day {
			t.Errorf("%d calls, %d held on %q; want 1 and 1 on %s", f.calls, f.held, f.callsDay, day)
		}
	})
	t.Run("a turn that did not retry gives its held call back", func(t *testing.T) {
		f := &floor{dailyCallCap: 10}
		f.reserve(day, "")
		f.settle(day, "", false)
		if f.calls != 1 || f.held != 0 {
			t.Errorf("%d calls, %d held; want 1 and 0", f.calls, f.held)
		}
	})
	t.Run("a turn that retried counts its held call", func(t *testing.T) {
		f := &floor{dailyCallCap: 10}
		f.reserve(day, "")
		f.settle(day, "", true)
		if f.calls != 2 || f.held != 0 {
			t.Errorf("%d calls, %d held; want 2 and 0", f.calls, f.held)
		}
	})
	t.Run("a turn starts when the cap leaves room for exactly its two calls", func(t *testing.T) {
		f := &floor{dailyCallCap: 4, calls: 2, callsDay: day}
		if !f.reserve(day, "") {
			t.Error("a turn was refused with two calls left under the cap")
		}
	})
	t.Run("a turn is refused when the cap leaves room for its first call but not its retry", func(t *testing.T) {
		f := &floor{dailyCallCap: 3, calls: 2, callsDay: day}
		if f.reserve(day, "") || f.calls != 2 || f.held != 0 {
			t.Errorf("a turn started with one call left: %d calls, %d held", f.calls, f.held)
		}
	})
	t.Run("the count starts again at the next UTC day", func(t *testing.T) {
		f := &floor{dailyCallCap: 4, calls: 4, callsDay: day}
		if f.reserve(day, "") {
			t.Fatal("a turn started past the cap")
		}
		if !f.reserve(nextDay, "") || f.calls != 1 || f.held != 1 || f.callsDay != nextDay {
			t.Errorf("new day: %d calls, %d held on %q; want the one turn on %s", f.calls, f.held, f.callsDay, nextDay)
		}
	})
	t.Run("the new day drops the calls the old day still held", func(t *testing.T) {
		f := &floor{dailyCallCap: 4}
		f.reserve(day, "")
		f.reserve(nextDay, "")
		f.settle(day, "", true)
		if f.calls != 1 || f.held != 1 {
			t.Errorf("%d calls, %d held after the old day's turn settled; want only the new day's turn", f.calls, f.held)
		}
	})
	t.Run("the cap's day is the UTC day, not the server's local day", func(t *testing.T) {
		local := time.Date(2026, 11, 13, 23, 30, 0, 0, time.FixedZone("UTC-5", -5*3600))
		if got := utcDay(local); got != nextDay {
			t.Errorf("%v is on %q, want the UTC day %s", local, got, nextDay)
		}
		synctest.Test(t, func(t *testing.T) {
			tbl := testTable(t)
			time.Sleep(time.Until(local))
			if got := tbl.waitForBudget(); got != nextDay || tbl.floor.callsDay != nextDay {
				t.Errorf("reserved on %q, counting %q; want the UTC day %s", got, tbl.floor.callsDay, nextDay)
			}
		})
	})
	t.Run("a cap of zero starts no turn", func(t *testing.T) {
		f := &floor{dailyCallCap: 0}
		if f.reserve(day, "") {
			t.Error("a turn started under a cap of zero")
		}
	})
	t.Run("a table's count starts again at the next UTC day", func(t *testing.T) {
		synctest.Test(t, func(t *testing.T) {
			tbl := testTable(t)
			time.Sleep(time.Until(time.Date(2026, 11, 13, 23, 59, 0, 0, time.UTC)))
			tbl.reserve(day)
			if c := tbl.Calls().CallsToday; c != 1 {
				t.Fatalf("before midnight: %d calls, want 1", c)
			}
			time.Sleep(2 * time.Minute)
			if c, shared := tbl.Calls().CallsToday, tbl.floor.usage(time.Now()).CallsToday; c != 0 || shared != 0 {
				t.Errorf("after midnight UTC before any turn: %d calls at the table and %d shared, want 0 and 0", c, shared)
			}
			tbl.reserve(nextDay)
			if c := tbl.Calls().CallsToday; c != 1 {
				t.Errorf("first turn of the new day: %d calls, want 1", c)
			}
		})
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
