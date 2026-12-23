package api

import (
	"compress/gzip"
	"encoding/json"
	"fmt"
	"io"
	"math"
	"net/http"
	"net/http/httptest"
	"reflect"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/rizzwareengineer/no-LLMit/engine/client"
	"github.com/rizzwareengineer/no-LLMit/engine/history"
	"github.com/rizzwareengineer/no-LLMit/engine/stats"
)

type replies = []client.LLMDecisionResponse

func statsHands(t *testing.T) []history.HandRecord {
	var hands []history.HandRecord
	play := func(holes [][]string, board []string, script replies) {
		h, _ := playTable(t, abc, nil, holes, board, script)
		h.HandID = fmt.Sprintf("tbl_stats-%06d", len(hands)+1)
		hands = append(hands, h)
	}
	play(nil, nil, replies{reply("RAISE", 30), reply("FOLD", 0), reply("CALL", 0),
		reply("CHECK", 0), reply("RAISE", 40), reply("FOLD", 0)})
	play([][]string{{"As", "Ad"}, {"7c", "2d"}, {"5h", "6h"}}, []string{"Kh", "9s", "4c", "3d", "Jh"},
		replies{reply("CALL", 0), reply("CALL", 0), reply("FOLD", 0),
			reply("CHECK", 0), reply("CHECK", 0), reply("CHECK", 0), reply("CHECK", 0), reply("CHECK", 0), reply("CHECK", 0)})
	play(nil, nil, replies{missed("illegal", "RAISE", 12), missed("unparseable", "FOLD", 0)})
	play([][]string{{"Ah", "2h"}, {"3c", "4d"}, {"Tc", "Js"}}, []string{"9h", "8h", "7c", "3h", "4s"},
		replies{reply("RAISE", 30), reply("FOLD", 0), reply("CALL", 0), reply("ALL_IN", 0), reply("CALL", 0)})
	play([][]string{{"As", "Ah"}, {"Ks", "Kh"}, {"4h", "5h"}}, []string{"Ac", "7d", "2c", "9s", "Qd"},
		replies{reply("RAISE", 30), reply("CALL", 0), reply("FOLD", 0),
			reply("CHECK", 0), reply("CHECK", 0), reply("ALL_IN", 0), reply("CALL", 0)})
	return hands
}

func newTestCache(load func() ([]history.HandRecord, error)) *statsCache {
	return &statsCache{load: fromSlice(load), dirty: make(chan struct{}, 1), pollEvery: statsPollEvery, retryWait: time.Hour, seen: map[string]bool{}, hub: newHub()}
}

func fromSlice(load func() ([]history.HandRecord, error)) func(eachHand) error {
	if load == nil {
		return nil
	}
	return func(each eachHand) error {
		hands, err := load()
		for _, h := range hands {
			each(h)
		}
		return err
	}
}

func projectAll(hands []history.HandRecord) []stats.Hand {
	out := make([]stats.Hand, len(hands))
	for i, h := range hands {
		out[i] = stats.Project(h)
	}
	return out
}

func collect(load func(eachHand) error) ([]history.HandRecord, error) {
	var out []history.HandRecord
	err := load(func(h history.HandRecord) { out = append(out, h) })
	return out, err
}

func fullStats(t *testing.T, c *statsCache) (json.RawMessage, stats.Stats) {
	t.Helper()
	c.hub.mu.RLock()
	frame := c.hub.stats
	c.hub.mu.RUnlock()
	var s stats.Stats
	if frame == nil {
		return nil, s
	}
	m := parseFrames(t, frame)[0]
	if err := json.Unmarshal(m.Payload, &s); m.Type != MsgStats || err != nil {
		t.Fatalf("the stream's full stats are a %s message, %v", m.Type, err)
	}
	return m.Payload, s
}

func gunzip(w *httptest.ResponseRecorder) []byte {
	if w.Header().Get("Content-Encoding") != "gzip" {
		return w.Body.Bytes()
	}
	zr, err := gzip.NewReader(w.Body)
	if err != nil {
		return nil
	}
	b, _ := io.ReadAll(zr)
	return b
}

func waitFor(t *testing.T, what string, ok func() bool) {
	t.Helper()
	for deadline := time.Now().Add(5 * time.Second); !ok(); time.Sleep(5 * time.Millisecond) {
		if time.Now().After(deadline) {
			t.Fatal("timed out waiting for " + what)
		}
	}
}

func TestStatsStay503UntilALoadSucceeds(t *testing.T) {
	hands := statsHands(t)
	failed := make(chan struct{})
	calls := 0
	c := newTestCache(func() ([]history.HandRecord, error) {
		if calls++; calls == 1 {
			close(failed)
			return nil, fmt.Errorf("database down")
		}
		return hands, nil
	})
	c.retryWait = 200 * time.Millisecond
	go c.run()
	<-failed
	c.Add(hands[0])
	time.Sleep(20 * time.Millisecond)
	if raw, _ := fullStats(t, c); raw != nil {
		t.Errorf("after a failed first load the stream holds stats %s", raw)
	}
	if code, tl := c.getTimeline(); code != http.StatusServiceUnavailable {
		t.Errorf("after a failed first load: %d with %d hands", code, tl.Hands)
	}
	waitFor(t, "the retry", func() bool { _, s := fullStats(t, c); return s.Scope.Hands == 5 })
}

func TestStatsHandsInPlayOrder(t *testing.T) {
	hands := statsHands(t)
	start := time.Date(2026, 11, 1, 20, 0, 0, 0, time.UTC)
	for i := range hands {
		hands[i].StartedAt, hands[i].EndedAt = start.Add(time.Duration(i)*time.Minute), start.Add(time.Duration(i)*time.Minute+30*time.Second)
	}
	c := newTestCache(nil)
	for _, i := range []int{3, 1, 4, 0, 2} {
		c.add(hands[i])
	}
	for i, h := range c.hands {
		if h.ID != hands[i].HandID {
			t.Fatalf("hand %d is %s, want %s", i, h.ID, hands[i].HandID)
		}
	}
	c.recompute()
	if _, all := fullStats(t, c); all.Scope.Hands != 5 {
		t.Errorf("scope %+v", all.Scope)
	}
}

func (c *statsCache) getTimeline() (int, stats.Timeline) {
	w := serveTimeline(c, nil)
	var tl stats.Timeline
	json.Unmarshal(gunzip(w), &tl)
	return w.Code, tl
}

func TestLoadSupabaseHandsPagesByStartAndHandIDWithASmallRowCap(t *testing.T) {
	const total, cap = 1201, 500
	at := func(i int) string { return fmt.Sprintf("2026-11-01T00:00:%02d.5+00:00", i/50) }
	keyset := regexp.MustCompile(`^\(started_at\.gt\."([^"]*)",and\(started_at\.eq\."([^"]*)",hand_id\.gt\."([^"]*)"\)\)$`)
	var filters []string
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		q := r.URL.Query()
		filters = append(filters, q.Get("or"))
		limit, _ := strconv.Atoi(q.Get("limit"))
		if q.Get("select") != "hand_id,started_at,doc" || q.Get("order") != "started_at,hand_id" || r.Header.Get("Range") != "" || q.Get("created_at") != "gte.2026-11-10T01:56:46.280093Z" {
			t.Errorf("select %q, order %q, range %q, created_at %q", q.Get("select"), q.Get("order"), r.Header.Get("Range"), q.Get("created_at"))
		}
		var afterAt, afterID string
		if f := q.Get("or"); f != "" {
			m := keyset.FindStringSubmatch(f)
			if m == nil || m[1] != m[2] {
				t.Fatalf("keyset filter %q", f)
			}
			afterAt, afterID = m[1], m[3]
		}
		rows := []string{}
		for i := 0; i < total && len(rows) < min(cap, limit); i++ {
			id := fmt.Sprintf("h%04d", i)
			if afterAt != "" && (at(i) < afterAt || at(i) == afterAt && id <= afterID) {
				continue
			}
			rows = append(rows, fmt.Sprintf(`{"hand_id":%q,"started_at":%q,"doc":{"schema":%d,"hand_id":%q}}`, id, at(i), history.Schema, id))
		}
		w.Write([]byte("[" + strings.Join(rows, ",") + "]"))
	}))
	defer srv.Close()

	var hands []history.HandRecord
	since := time.Date(2026, 11, 9, 20, 56, 46, 280093000, time.FixedZone("EST", -5*3600))
	err := loadSupabaseHands(srv.URL, "k", since, func(h history.HandRecord) { hands = append(hands, h) })
	if err != nil || len(hands) != total {
		t.Fatalf("%d hands, %v", len(hands), err)
	}
	for i, h := range hands {
		if h.HandID != fmt.Sprintf("h%04d", i) {
			t.Fatalf("hand %d is %s", i, h.HandID)
		}
	}
	if len(filters) != 4 || filters[0] != "" || filters[1] != `(started_at.gt."2026-11-01T00:00:09.5+00:00",and(started_at.eq."2026-11-01T00:00:09.5+00:00",hand_id.gt."h0499"))` {
		t.Errorf("filters %q", filters)
	}
}

func TestStatsPollsOnlyNewHands(t *testing.T) {
	hands := statsHands(t)
	var mu sync.Mutex
	loads, since := 0, []time.Time{}
	c := newTestCache(func() ([]history.HandRecord, error) {
		mu.Lock()
		defer mu.Unlock()
		loads++
		return hands[:2:2], nil
	})
	c.loadSince = func(s time.Time, each eachHand) error {
		mu.Lock()
		since = append(since, s)
		first := len(since) == 1
		mu.Unlock()
		if !first {
			each(hands[2])
			each(hands[3])
		}
		return nil
	}
	c.pollEvery = 20 * time.Millisecond
	c.seated = []string{"A", "B"}
	start := time.Now()
	go c.run()
	waitFor(t, "2 hands", func() bool { _, s := fullStats(t, c); return s.Scope.Hands == 2 })
	c.Add(hands[3])
	waitFor(t, "4 hands", func() bool { _, s := fullStats(t, c); return s.Scope.Hands == 4 })
	time.Sleep(60 * time.Millisecond)
	mu.Lock()
	defer mu.Unlock()
	if _, s := fullStats(t, c); s.Scope.Hands != 4 || loads != 1 {
		t.Errorf("%d hands after %d full loads, want 4 after 1", s.Scope.Hands, loads)
	}
	if len(since) < 2 || since[0].Before(start.Add(-time.Minute)) || since[0].After(time.Now().Add(-time.Minute)) {
		t.Fatalf("polled since %v, want a minute before the load at %v", since, start)
	}
	for i := 1; i < len(since); i++ {
		if since[i].Before(since[i-1]) {
			t.Errorf("polled since %v, want each poll to start where the last one did", since)
		}
	}
}

func TestStatsOfRandomHandsAddUp(t *testing.T) {
	hands := playRandomHands(t, 5, 2)
	s := stats.Compute(hands)
	net, aiev := 0, 0.0
	for _, m := range s.Models {
		net += m.NetChips
		aiev += m.AIEVBB100 * float64(m.Hands) / 100
	}
	if net != 0 || math.Abs(aiev) > 1e-6 {
		t.Errorf("nets add up to %d chips, all-in EV to %.9f BB; want 0, 0", net, aiev)
	}
}

func TestStatsPerTable(t *testing.T) {
	hands := statsHands(t)
	micro := hands[0]
	micro.HandID, micro.TableKey, micro.Config.SmallBlind, micro.Config.BigBlind = "micro-1", "1-2-100bb", 1, 2
	high := hands[1]
	high.HandID, high.TableKey, high.Config.SmallBlind, high.Config.BigBlind = "high-1", "25-50-500bb", 25, 50
	c := newTestCache(nil)
	c.tables = []*Table{
		{cfg: tableConfig{1, 2, 100, false}},
		{cfg: tableConfig{5, 10, 200, false}},
		{cfg: tableConfig{5, 10, 100, false}},
	}
	if code, _ := c.getTimeline(); code != http.StatusServiceUnavailable {
		t.Errorf("before the first load: %d", code)
	}
	for _, h := range append(hands, micro, high) {
		c.add(h)
	}
	c.recompute()

	_, all := fullStats(t, c)
	if all.Scope.Hands != 7 || all.Scope.BigBlind != 10 {
		t.Errorf("combined scope %+v", all.Scope)
	}
	for _, m := range all.Models {
		if want := m.BB100 * float64(m.Hands) / 100 * 10; math.Abs(float64(m.NetChips)-want) > 1 {
			t.Errorf("%s: net_chips %d, bb100 %.2f over %d hands says %.0f", m.Name, m.NetChips, m.BB100, m.Hands, want)
		}
	}
	got := map[string]int{}
	for _, tb := range all.Tables {
		got[tb.Key] = tb.Hands
	}
	if want := map[string]int{"1-2-100bb": 1, "5-10-200bb": 5}; !reflect.DeepEqual(got, want) {
		t.Errorf("hands per table %v, want %v: no hand at 5-10-100bb, and 25-50-500bb is not configured", got, want)
	}
	if _, tl := c.getTimeline(); tl.Hands != 7 || !slices.Equal(slices.Sorted(slices.Values(tl.Tables)), []string{"1-2-100bb", "5-10-200bb"}) {
		t.Errorf("timeline: %d hands at %v, want 7 at the two tables with hands", tl.Hands, tl.Tables)
	}
}

func TestStatsOfNoHandsStillSendTheirFirstMessage(t *testing.T) {
	c := newTestCache(nil)
	c.recompute()
	c.recompute()
	frames := c.hub.since(0, false).frames
	if len(frames) != 1 {
		t.Fatalf("%d messages for no hands, want 1", len(frames))
	}
	m := parseFrames(t, frames[0])[0]
	full, s := fullStats(t, c)
	if m.Type != MsgStats || string(m.Payload) != string(full) || s.Models == nil || len(s.Models) != 0 || s.Scope.Hands != 0 {
		t.Errorf("first message %s %s, full stats %s", m.Type, m.Payload, full)
	}
	if code, tl := c.getTimeline(); code != http.StatusOK || tl.Hands != 0 {
		t.Errorf("timeline of no hands: %d, %d hands", code, tl.Hands)
	}
}

func TestStatsServeEachLiveTablesMatrixFromTheSameRecompute(t *testing.T) {
	hands := statsHands(t)
	hands[0].TableKey = "5-10-200bb"
	hands[1].TableKey = "1-2-200bb"
	hands[2].TableKey = "9-18-200bb"
	c := newTestCache(nil)
	for _, cfg := range []tableConfig{{1, 2, 200, true}, {5, 10, 200, false}} {
		c.tables = append(c.tables, &Table{cfg: cfg})
	}
	for _, h := range hands {
		c.add(h)
	}
	c.recompute()
	_, s := fullStats(t, c)
	got := map[string]int{}
	for _, tb := range s.Tables {
		got[tb.Key] = tb.Hands
	}
	byBlinds := 0
	for _, h := range hands[3:] {
		if h.TableKey == "" && h.Config.SmallBlind == 5 && h.Config.BigBlind == 10 {
			byBlinds++
		}
	}
	if len(got) != 2 || got["1-2-200bb"] != 1 || got["5-10-200bb"] != 1+byBlinds {
		t.Errorf("tables %v, want 1-2-200bb: 1 and 5-10-200bb: %d", got, 1+byBlinds)
	}
	_, tl := c.getTimeline()
	if len(tl.Tables) != 2 || len(tl.LineupTables) != len(tl.Lineups) {
		t.Errorf("timeline tables %v with %d lineup tables for %d lineups", tl.Tables, len(tl.LineupTables), len(tl.Lineups))
	}
}

func TestASeatThatCollectsAnUncontestedSidePotHasWonMoneyAtShowdown(t *testing.T) {
	s := stats.Compute([]history.HandRecord{sidePotHand(t)})
	wsd := map[string]float64{}
	for _, m := range s.Models {
		if m.WSD != nil {
			wsd[m.Name] = *m.WSD
		}
	}
	if want := map[string]float64{"A": 1, "B": 1}; !reflect.DeepEqual(wsd, want) {
		t.Errorf("W$SD %v, want %v: A showed down and collected the side pot C folded out of, B won the main pot, C never showed down", wsd, want)
	}
}
