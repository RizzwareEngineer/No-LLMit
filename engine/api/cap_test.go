package api

import (
	"testing"
	"time"
)

func TestTheDailyCallCap(t *testing.T) {
	const day, nextDay = "2026-11-13", "2026-11-14"
	t.Run("a turn counts its first call and holds one back for a retry", func(t *testing.T) {
		f := &floor{dailyCallCap: 10}
		if !f.reserve(day) || f.calls != 1 || f.held != 1 || f.callsDay != day {
			t.Errorf("%d calls, %d held on %q; want 1 and 1 on %s", f.calls, f.held, f.callsDay, day)
		}
	})
	t.Run("a turn that did not retry gives its held call back", func(t *testing.T) {
		f := &floor{dailyCallCap: 10}
		f.reserve(day)
		f.settle(day, false)
		if f.calls != 1 || f.held != 0 {
			t.Errorf("%d calls, %d held; want 1 and 0", f.calls, f.held)
		}
	})
	t.Run("a turn that retried counts its held call", func(t *testing.T) {
		f := &floor{dailyCallCap: 10}
		f.reserve(day)
		f.settle(day, true)
		if f.calls != 2 || f.held != 0 {
			t.Errorf("%d calls, %d held; want 2 and 0", f.calls, f.held)
		}
	})
	t.Run("a turn starts when the cap leaves room for exactly its two calls", func(t *testing.T) {
		f := &floor{dailyCallCap: 4, calls: 2, callsDay: day}
		if !f.reserve(day) {
			t.Error("a turn was refused with two calls left under the cap")
		}
	})
	t.Run("a turn is refused when the cap leaves room for its first call but not its retry", func(t *testing.T) {
		f := &floor{dailyCallCap: 3, calls: 2, callsDay: day}
		if f.reserve(day) || f.calls != 2 || f.held != 0 {
			t.Errorf("a turn started with one call left: %d calls, %d held", f.calls, f.held)
		}
	})
	t.Run("a held retry keeps every other table from starting a turn past the cap", func(t *testing.T) {
		tables, _ := testTables(defaultTables[:2]...)
		tables[0].dailyCallCap = 3
		if !tables[0].reserve(day) || tables[1].reserve(day) {
			t.Fatal("the second table started a turn the first table's held retry leaves no room for")
		}
		tables[0].settle(day, false)
		if !tables[1].reserve(day) {
			t.Error("the second table could not start once the first gave its retry back")
		}
	})
	t.Run("two tables draw from one counter", func(t *testing.T) {
		tables, _ := testTables(defaultTables[:2]...)
		tables[0].reserve(day)
		tables[1].reserve(day)
		tables[1].settle(day, true)
		if tables[0].calls != 3 || tables[1].calls != 3 || tables[0].floor != tables[1].floor {
			t.Errorf("table calls %d and %d, want both to read the shared 3", tables[0].calls, tables[1].calls)
		}
	})
	t.Run("every table's usage shows the one shared count", func(t *testing.T) {
		tables, _ := testTables(defaultTables[:2]...)
		today := tables[0].now().UTC().Format("2006-01-02")
		tables[0].reserve(today)
		tables[1].reserve(today)
		if a, b := tables[0].Usage(), tables[1].Usage(); a.CallsToday != 2 || b.CallsToday != 2 || a.DailyCallCap != b.DailyCallCap {
			t.Errorf("usage %+v and %+v, want 2 calls today on both", a, b)
		}
	})
	t.Run("the count starts again at the next UTC day", func(t *testing.T) {
		f := &floor{dailyCallCap: 4, calls: 4, callsDay: day}
		if f.reserve(day) {
			t.Fatal("a turn started past the cap")
		}
		if !f.reserve(nextDay) || f.calls != 1 || f.held != 1 || f.callsDay != nextDay {
			t.Errorf("new day: %d calls, %d held on %q; want the one turn on %s", f.calls, f.held, f.callsDay, nextDay)
		}
	})
	t.Run("the new day drops the calls the old day still held", func(t *testing.T) {
		f := &floor{dailyCallCap: 4}
		f.reserve(day)
		f.reserve(nextDay)
		if f.calls != 1 || f.held != 1 {
			t.Errorf("%d calls, %d held; want only the new day's turn", f.calls, f.held)
		}
	})
	t.Run("settling a turn with nothing held changes nothing", func(t *testing.T) {
		f := &floor{dailyCallCap: 10}
		f.reserve(day)
		f.settle(day, false)
		f.settle(day, true)
		if f.calls != 1 || f.held != 0 {
			t.Errorf("%d calls, %d held after a second settle; want 1 and 0", f.calls, f.held)
		}
	})
	t.Run("the cap's day is the UTC day, not the server's local day", func(t *testing.T) {
		tbl := testTable(t)
		fakeClock(tbl, time.Date(2026, 11, 13, 23, 30, 0, 0, time.FixedZone("UTC-5", -5*3600)))
		tbl.waitForBudget()
		if tbl.budgetDay != nextDay || tbl.callsDay != nextDay {
			t.Errorf("reserved on %q, counting %q; want the UTC day %s", tbl.budgetDay, tbl.callsDay, nextDay)
		}
	})
	t.Run("a cap of zero starts no turn", func(t *testing.T) {
		f := &floor{dailyCallCap: 0}
		if f.reserve(day) {
			t.Error("a turn started under a cap of zero")
		}
	})
}
