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
	mu           sync.Mutex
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
	f.mu.Lock()
	defer f.mu.Unlock()
	if ctx.Err() != nil {
		return false
	}
	f.saves.Add(1)
	return true
}

func (f *floor) waitForSaves() {
	f.mu.Lock()
	f.mu.Unlock()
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
	f.mu.Lock()
	defer f.mu.Unlock()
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
	f.mu.Lock()
	defer f.mu.Unlock()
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

func (t *Table) isOpen() bool {
	if t.hoursZone == nil {
		return true
	}
	h := t.now().In(t.hoursZone).Hour()
	return h >= t.openHour && h < t.closeHour
}

func (f *floor) nextOpen(now time.Time) time.Time {
	now = now.In(f.hoursZone)
	open := time.Date(now.Year(), now.Month(), now.Day(), f.openHour, 0, 0, 0, f.hoursZone)
	if !open.After(now) {
		open = open.AddDate(0, 0, 1)
	}
	return open
}

func (t *Table) waitForOpenHours() {
	closed := false
	for !t.isOpen() {
		if !closed {
			closed = true
			log.Printf("Table %s closed for the day (open %d to %d %s)", t.cfg.key(), t.openHour, t.closeHour, t.hoursZone)
			t.mu.Lock()
			t.setNotice(TableNoticePayload{
				Kind:      NoticeClosed,
				Message:   "The table is closed.",
				ReopensAt: t.nextOpen(t.now()).Format(time.RFC3339),
			})
			t.mu.Unlock()
		}
		t.pause(10 * time.Second)
	}
	if closed {
		log.Printf("Table %s open", t.cfg.key())
		t.mu.Lock()
		if t.notice.Kind == NoticeClosed {
			t.setNotice(TableNoticePayload{})
		}
		t.mu.Unlock()
	}
}

type TableUsage struct {
	CallsToday   int    `json:"callsToday"`
	DailyCallCap int    `json:"dailyCallCap"`
	Open         bool   `json:"open"`
	OpenHour     int    `json:"openHour"`
	CloseHour    int    `json:"closeHour"`
	Timezone     string `json:"timezone,omitempty"`
	Spectators   int    `json:"spectators"`
}

type TableCalls struct {
	CallsToday int  `json:"callsToday"`
	Off        bool `json:"off,omitempty"`
}

func (t *Table) Calls() TableCalls {
	c := TableCalls{Off: t.cfg.Off}
	t.floor.mu.Lock()
	defer t.floor.mu.Unlock()
	if t.callsDay == t.now().UTC().Format("2006-01-02") {
		c.CallsToday = t.tableCalls[t.cfg.key()]
	}
	return c
}

func (t *Table) Usage() TableUsage {
	t.floor.mu.Lock()
	calls := t.calls
	if t.callsDay != t.now().UTC().Format("2006-01-02") {
		calls = 0
	}
	t.floor.mu.Unlock()
	u := TableUsage{
		CallsToday:   calls,
		DailyCallCap: t.dailyCallCap,
		Open:         t.isOpen(),
		OpenHour:     t.openHour,
		CloseHour:    t.closeHour,
		Spectators:   int(t.hub.open.Load()),
	}
	if t.hoursZone != nil {
		u.Timezone = t.hoursZone.String()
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
		t.mu.Lock()
		if spent {
			if t.notice.Kind == NoticeCap {
				t.setNotice(TableNoticePayload{})
				log.Printf("Daily call cap reset, table %s resumed", t.cfg.key())
			}
			t.mu.Unlock()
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
		t.mu.Unlock()
		t.pause(10 * time.Second)
	}
}
