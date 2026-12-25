package api

import (
	"context"
	"log"
	"sync"
	"time"

	"github.com/rizzwareengineer/no-LLMit/engine/client"
	"github.com/rizzwareengineer/no-LLMit/engine/history"
	"github.com/rizzwareengineer/no-LLMit/engine/store"
)

type floor struct {
	hub     *hub
	models  modelService
	saver   store.HandSaver
	onSaved func(history.HandRecord)

	countsMu     sync.Mutex
	dailyCallCap int
	calls        int
	held         int
	callsDay     string
	tableCalls   map[string]int
	pace         float64
	lineup       client.Lineup
	seed         int64
	engineCommit string

	openHour  int
	closeHour int
	hoursZone *time.Location

	saves sync.RWMutex
}

func (f *floor) beginSave(ctx context.Context) bool {
	return ctx.Err() == nil && f.saves.TryRLock()
}

func (f *floor) endSave() { f.saves.RUnlock() }

func (f *floor) stopSaves() { f.saves.Lock() }

func newFloor(c Config, models modelService, saver store.HandSaver) *floor {
	f := &floor{hub: newHub(), models: models, saver: saver, dailyCallCap: c.DailyCallCap, openHour: c.OpenHour, closeHour: c.CloseHour, hoursZone: c.Zone, pace: c.Pace, seed: c.Seed, engineCommit: c.EngineCommit}
	if f.hoursZone != nil {
		log.Printf("Table hours: %d to %d %s", f.openHour, f.closeHour, f.hoursZone)
	}
	return f
}

func (f *floor) restoreCalls(ctx context.Context, saved store.HandLoader) bool {
	type tableDay struct{ day, key string }
	for ctx.Err() == nil {
		calls := map[tableDay]int{}
		midnight := time.Now().UTC().Truncate(24 * time.Hour)
		err := saved.LoadNew(midnight.Add(-time.Minute), func(h history.HandRecord) {
			for _, a := range h.Actions {
				calls[tableDay{utcDay(h.AskedAt(a)), h.TableKey}] += a.Requests(f.lineup.CallsPerTurn)
			}
		})
		if err == nil {
			f.countsMu.Lock()
			defer f.countsMu.Unlock()
			f.startDay(utcDay(time.Now()))
			for on, made := range calls {
				if on.day == f.callsDay {
					f.count(on.key, made)
				}
			}
			log.Printf("Calls today from the saved hands: %d of %d", f.calls, f.dailyCallCap)
			return true
		}
		log.Printf("!!! No table starts before today's calls are counted; loading the saved hands failed: %v", err)
		waitOrStop(ctx, statsRetryEvery)
	}
	return false
}

func (f *floor) startDay(day string) {
	f.callsDay, f.calls, f.held, f.tableCalls = day, 0, 0, map[string]int{}
}

func (f *floor) reserve(key string) (day string, ok bool) {
	f.countsMu.Lock()
	defer f.countsMu.Unlock()
	day = utcDay(time.Now())
	if f.callsDay != day {
		f.startDay(day)
	}
	if f.lineup.CallsPerTurn > f.dailyCallCap-f.calls-f.held {
		return day, false
	}
	f.count(key, 1)
	f.held += f.lineup.CallsPerTurn - 1
	return day, true
}

func (f *floor) settle(day, key string, made int) {
	f.countsMu.Lock()
	defer f.countsMu.Unlock()
	if f.callsDay != day {
		return
	}
	f.held -= f.lineup.CallsPerTurn - 1
	f.count(key, made-1)
}

func (f *floor) count(key string, calls int) {
	f.calls += calls
	f.tableCalls[key] += calls
}

func (f *floor) isOpen(now time.Time) bool {
	if f.hoursZone == nil {
		return true
	}
	h := now.In(f.hoursZone).Hour()
	return h >= f.openHour && h < f.closeHour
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
	for !t.floor.isOpen(time.Now()) {
		if !closed {
			closed = true
			log.Printf("Table %s closed for the day (open %d to %d %s)", t.cfg.key(), t.floor.openHour, t.floor.closeHour, t.floor.hoursZone)
			t.setNotice(TableNoticePayload{
				Kind:      NoticeClosed,
				Message:   "The table is closed.",
				ReopensAt: t.floor.nextOpen(time.Now()).Format(time.RFC3339),
			})
		}
		time.Sleep(10 * time.Second)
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

func (f *floor) callsOn(day string) int {
	f.countsMu.Lock()
	defer f.countsMu.Unlock()
	if f.callsDay != day {
		return 0
	}
	return f.calls
}

func (f *floor) tableCallsOn(day, key string) int {
	f.countsMu.Lock()
	defer f.countsMu.Unlock()
	if f.callsDay != day {
		return 0
	}
	return f.tableCalls[key]
}

func utcDay(now time.Time) string { return now.UTC().Format(time.DateOnly) }

func (f *floor) usage(now time.Time) TableUsage {
	u := TableUsage{
		CallsToday:   f.callsOn(utcDay(now)),
		DailyCallCap: f.dailyCallCap,
		Open:         f.isOpen(now),
		Spectators:   int(f.hub.open.Load()),
	}
	if f.hoursZone != nil {
		u.OpensAt = f.hourOfDay(now, f.openHour).UnixMilli()
		u.ClosesAt = f.hourOfDay(now, f.closeHour).UnixMilli()
	}
	return u
}

func (t *Table) Calls() TableCalls {
	return TableCalls{CallsToday: t.floor.tableCallsOn(utcDay(time.Now()), t.cfg.key()), Off: t.cfg.Off}
}

func (f *floor) paced(d time.Duration) time.Duration { return time.Duration(float64(d) * f.pace) }

func (t *Table) waitForBudget() string {
	day, ok := t.floor.reserve(t.cfg.key())
	for ; !ok; day, ok = t.floor.reserve(t.cfg.key()) {
		if t.notice.Kind != NoticeCap {
			log.Printf("Daily call cap reached (%d), table %s stopped", t.floor.dailyCallCap, t.cfg.key())
			t.setNotice(TableNoticePayload{
				Kind:      NoticeCap,
				Message:   "Daily LLM call limit reached.",
				ReopensAt: time.Now().UTC().Truncate(24 * time.Hour).Add(24 * time.Hour).Format(time.RFC3339),
			})
		}
		time.Sleep(10 * time.Second)
	}
	if t.notice.Kind == NoticeCap {
		t.setNotice(TableNoticePayload{})
		log.Printf("Daily call cap reset, table %s resumed", t.cfg.key())
	}
	return day
}
