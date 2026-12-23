package api

import (
	"context"
	"log"
	"math"
	"sync"
	"sync/atomic"
	"time"
)

const callsPerTurn = 2

type floor struct {
	countsMu     sync.Mutex
	dailyCallCap int
	calls        int
	held         int
	callsDay     string
	tableCalls   map[string]int
	pace         atomic.Uint64
	turnBudget   time.Duration

	openHour  int
	closeHour int
	hoursZone *time.Location

	saves sync.WaitGroup
}

func (f *floor) beginSave(ctx context.Context) bool {
	f.countsMu.Lock()
	defer f.countsMu.Unlock()
	if ctx.Err() != nil {
		return false
	}
	f.saves.Add(1)
	return true
}

func (f *floor) waitForSaves() {
	f.countsMu.Lock()
	f.countsMu.Unlock()
	f.saves.Wait()
}

func newFloor(c Config) *floor {
	f := &floor{dailyCallCap: c.DailyCallCap, openHour: c.OpenHour, closeHour: c.CloseHour, hoursZone: c.Zone}
	f.setPace(c.Pace)
	if f.hoursZone != nil {
		log.Printf("Table hours: %d to %d %s", f.openHour, f.closeHour, f.hoursZone)
	}
	return f
}

func (f *floor) reserve(day, key string) bool {
	f.countsMu.Lock()
	defer f.countsMu.Unlock()
	if f.callsDay != day {
		f.callsDay, f.calls, f.held, f.tableCalls = day, 0, 0, nil
	}
	if f.calls+f.held+callsPerTurn > f.dailyCallCap {
		return false
	}
	f.calls++
	f.countTable(key)
	f.held += callsPerTurn - 1
	return true
}

func (f *floor) settle(day, key string, retried bool) {
	f.countsMu.Lock()
	defer f.countsMu.Unlock()
	if f.callsDay != day || f.held < callsPerTurn-1 {
		return
	}
	f.held -= callsPerTurn - 1
	if retried {
		f.calls++
		f.countTable(key)
	}
}

func (f *floor) countTable(key string) {
	if f.tableCalls == nil {
		f.tableCalls = map[string]int{}
	}
	f.tableCalls[key]++
}

func (t *Table) reserve(day string) bool { return t.floor.reserve(day, t.cfg.key()) }

func (t *Table) settle(day string, retried bool) { t.floor.settle(day, t.cfg.key(), retried) }

func (t *Table) isOpen(now time.Time) bool {
	if t.hoursZone == nil {
		return true
	}
	h := now.In(t.hoursZone).Hour()
	return h >= t.openHour && h < t.closeHour
}

func (f *floor) hourOfDay(moment time.Time, hour int) time.Time {
	y, m, d := moment.In(f.hoursZone).Date()
	return time.Date(y, m, d, hour, 0, 0, 0, f.hoursZone)
}

func (f *floor) nextOpen(now time.Time) time.Time {
	open := f.hourOfDay(now, f.openHour)
	if !open.After(now) {
		open = f.hourOfDay(now, f.openHour+24)
	}
	return open
}

func (t *Table) waitForOpenHours() {
	closed := false
	for !t.isOpen(t.now()) {
		if !closed {
			closed = true
			log.Printf("Table %s closed for the day (open %d to %d %s)", t.cfg.key(), t.openHour, t.closeHour, t.hoursZone)
			t.setNotice(TableNoticePayload{
				Kind:      NoticeClosed,
				Message:   "The table is closed.",
				ReopensAt: t.nextOpen(t.now()).Format(time.RFC3339),
			})
		}
		t.pause(10 * time.Second)
	}
	if closed {
		log.Printf("Table %s open", t.cfg.key())
		if t.notice.Kind == NoticeClosed {
			t.setNotice(TableNoticePayload{})
		}
	}
}

type TableUsage struct {
	CallsToday   int   `json:"callsToday"`
	DailyCallCap int   `json:"dailyCallCap"`
	Open         bool  `json:"open"`
	OpensAt      int64 `json:"opensAt,omitempty"`
	ClosesAt     int64 `json:"closesAt,omitempty"`
	Spectators   int   `json:"spectators"`
}

type TableCalls struct {
	CallsToday int  `json:"callsToday"`
	Off        bool `json:"off,omitempty"`
}

func (t *Table) Calls() TableCalls {
	c := TableCalls{Off: t.cfg.Off}
	t.countsMu.Lock()
	defer t.countsMu.Unlock()
	if t.callsDay == t.now().UTC().Format("2006-01-02") {
		c.CallsToday = t.tableCalls[t.cfg.key()]
	}
	return c
}

func (t *Table) Usage() TableUsage {
	now := t.now()
	t.countsMu.Lock()
	calls := t.calls
	if t.callsDay != now.UTC().Format("2006-01-02") {
		calls = 0
	}
	t.countsMu.Unlock()
	u := TableUsage{
		CallsToday:   calls,
		DailyCallCap: t.dailyCallCap,
		Open:         t.isOpen(now),
		Spectators:   int(t.hub.open.Load()),
	}
	if t.hoursZone != nil {
		u.OpensAt = t.hourOfDay(now, t.openHour).UnixMilli()
		u.ClosesAt = t.hourOfDay(now, t.closeHour).UnixMilli()
	}
	return u
}

func (f *floor) Pace() float64                       { return math.Float64frombits(f.pace.Load()) }
func (f *floor) setPace(p float64)                   { f.pace.Store(math.Float64bits(p)) }
func (f *floor) paced(d time.Duration) time.Duration { return time.Duration(float64(d) * f.Pace()) }

func (t *Table) waitForBudget() string {
	for {
		day := t.now().UTC().Format("2006-01-02")
		spent := t.reserve(day)
		if spent {
			if t.notice.Kind == NoticeCap {
				t.setNotice(TableNoticePayload{})
				log.Printf("Daily call cap reset, table %s resumed", t.cfg.key())
			}
			return day
		}
		if t.notice.Kind != NoticeCap {
			log.Printf("Daily call cap reached (%d), table %s stopped", t.dailyCallCap, t.cfg.key())
			t.setNotice(TableNoticePayload{
				Kind:      NoticeCap,
				Message:   "Daily LLM call limit reached.",
				ReopensAt: t.now().UTC().Truncate(24 * time.Hour).Add(24 * time.Hour).Format(time.RFC3339),
			})
		}
		t.pause(10 * time.Second)
	}
}
