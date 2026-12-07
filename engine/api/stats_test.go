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
	return &statsCache{load: fromSlice(load), dirty: make(chan struct{}, 1), pollEvery: statsPollEvery, retryWait: time.Hour, seen: map[string]bool{}}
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

func holdAll(hands []history.HandRecord) []heldHand {
	out := make([]heldHand, len(hands))
	for i, h := range hands {
		out[i] = hold(h)
	}
	return out
}

func collect(load func(eachHand) error) ([]history.HandRecord, error) {
	var out []history.HandRecord
	err := load(func(h history.HandRecord) { out = append(out, h) })
	return out, err
}

func (c *statsCache) get(url string) (int, stats.Stats) {
	w := httptest.NewRecorder()
	c.handle(w, httptest.NewRequest("GET", url, nil))
	var s stats.Stats
	json.Unmarshal(gunzip(w), &s)
	return w.Code, s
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

func TestTrimHandKeepsWhatStatsRead(t *testing.T) {
	hands := statsHands(t)
	var trimmed []history.HandRecord
	for _, h := range hands {
		trimmed = append(trimmed, trimHand(h))
	}
	want, _ := json.Marshal(stats.Compute(hands))
	got, _ := json.Marshal(stats.Compute(trimmed))
	if string(got) != string(want) {
		t.Errorf("trimmed stats differ:\n%s\nwant\n%s", got, want)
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
	if code, s := c.get("/api/stats"); code != http.StatusServiceUnavailable {
		t.Errorf("after a failed first load: %d with %d hands", code, s.Scope.Hands)
	}
	waitFor(t, "the retry", func() bool { _, s := c.get("/api/stats"); return s.Scope.Hands == 5 })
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
	if _, all := c.get("/api/stats"); all.Scope.Hands != 5 {
		t.Errorf("scope %+v", all.Scope)
	}
}

func (c *statsCache) getTimeline(url string) (int, stats.Timeline) {
	w := httptest.NewRecorder()
	c.handleTimeline(w, httptest.NewRequest("GET", url, nil))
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
		if q.Get("order") != "started_at,hand_id" || r.Header.Get("Range") != "" || q.Get("created_at") != "gte.2026-11-10T01:56:46.280093Z" {
			t.Errorf("order %q, range %q, created_at %q", q.Get("order"), r.Header.Get("Range"), q.Get("created_at"))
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
			rows = append(rows, fmt.Sprintf(`{"hand_id":%q,"started_at":%q,"doc":{"hand_id":%q}}`, id, at(i), id))
		}
		w.Write([]byte("[" + strings.Join(rows, ",") + "]"))
	}))
	defer srv.Close()

	var hands []history.HandRecord
	since := time.Date(2026, 11, 9, 20, 56, 46, 280093000, time.FixedZone("EST", -5*3600))
	err := loadSupabaseHands(srv.URL, "k", since, "hand_id,started_at,doc", func(h history.HandRecord) { hands = append(hands, h) })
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
	waitFor(t, "2 hands", func() bool { _, s := c.get("/api/stats"); return s.Scope.Hands == 2 })
	c.Add(hands[3])
	waitFor(t, "4 hands", func() bool { _, s := c.get("/api/stats"); return s.Scope.Hands == 4 })
	time.Sleep(60 * time.Millisecond)
	mu.Lock()
	defer mu.Unlock()
	if _, s := c.get("/api/stats"); s.Scope.Hands != 4 || loads != 1 {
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
	stats.WarmAIEV(hands, -1)
	s := stats.Compute(hands)
	net, aiev := 0, 0.0
	for _, m := range s.Models {
		net += m.NetChips
		aiev += m.AIEVBB100 * float64(m.Hands) / 100
	}
	if s.Partial || net != 0 || math.Abs(aiev) > 1e-6 {
		t.Errorf("partial %v, nets add up to %d chips, all-in EV to %.9f BB; want false, 0, 0", s.Partial, net, aiev)
	}
}

func TestStatsPerTable(t *testing.T) {
	hands := statsHands(t)
	micro := hands[0]
	micro.HandID, micro.TableKey, micro.Config.SmallBlind, micro.Config.BigBlind = "micro-1", "1-2-100bb", 1, 2
	high := hands[1]
	high.HandID, high.TableKey, high.Config.SmallBlind, high.Config.BigBlind = "high-1", "25-50-500bb", 25, 50
	c := newTestCache(nil)
	c.hub = newHub()
	c.tables = []*Table{
		{cfg: tableConfig{1, 2, 100, false}, seated: []string{"B", "C", "A"}},
		{cfg: tableConfig{5, 10, 200, false}, seated: []string{"A", "B", "C"}},
		{cfg: tableConfig{5, 10, 100, false}},
	}
	if code, _ := c.get("/api/stats?table=1-2-100bb"); code != http.StatusServiceUnavailable {
		t.Errorf("before the first load: %d", code)
	}
	for _, h := range append(hands, micro, high) {
		c.add(h)
	}
	c.recompute()

	_, all := c.get("/api/stats")
	if all.Scope.Hands != 7 || all.Scope.BigBlind != 10 {
		t.Errorf("combined scope %+v", all.Scope)
	}
	for _, m := range all.Models {
		if want := m.BB100 * float64(m.Hands) / 100 * 10; math.Abs(float64(m.NetChips)-want) > 1 {
			t.Errorf("%s: net_chips %d, bb100 %.2f over %d hands says %.0f", m.Name, m.NetChips, m.BB100, m.Hands, want)
		}
	}
	for key, want := range map[string]int{"1-2-100bb": 1, "5-10-200bb": 5, "5-10-100bb": 0} {
		code, s := c.get("/api/stats?table=" + key)
		if code != http.StatusOK || s.Scope.Hands != want {
			t.Errorf("%s: %d, scope %+v; want %d hands", key, code, s.Scope, want)
		}
		if _, tl := c.getTimeline("/api/stats/timeline?table=" + key); tl.Hands != want {
			t.Errorf("%s timeline: %d hands, want %d", key, tl.Hands, want)
		}
	}
	if _, s := c.get("/api/stats?table=1-2-100bb"); s.Scope.BigBlind != 2 || !reflect.DeepEqual(s.Seated, []string{"B", "C", "A"}) {
		t.Errorf("1/2 table: scope %+v, seated %v", s.Scope, s.Seated)
	}
	if code, _ := c.get("/api/stats?table=25-50-500bb"); code != http.StatusNotFound {
		t.Errorf("a table not configured: %d, want 404", code)
	}

	sent := map[string]bool{}
	for _, f := range c.hub.since(0, false).frames {
		for _, m := range parseFrames(t, f) {
			if m.Type == MsgTableStats {
				sent[m.Table] = true
			}
		}
	}
	if len(sent) != 3 {
		t.Errorf("table_stats sent for %v, want each of the 3 configured tables", sent)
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
	_, s := c.get("/api/stats")
	got, off := map[string]int{}, map[string]bool{}
	for _, tb := range s.Tables {
		got[tb.Key], off[tb.Key] = tb.Hands, tb.Off
	}
	if !off["1-2-200bb"] || off["5-10-200bb"] {
		t.Errorf("tables marked as not running %v, want 1-2-200bb only", off)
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
	_, one := c.get("/api/stats?table=5-10-200bb")
	if one.Tables != nil || one.Scope.Hands != got["5-10-200bb"] {
		t.Errorf("the 5/10 table's own stats carry tables %v over %d hands", one.Tables, one.Scope.Hands)
	}
	_, tl := c.getTimeline("/api/stats/timeline")
	if len(tl.Tables) != 2 || len(tl.LineupTables) != len(tl.Lineups) {
		t.Errorf("timeline tables %v with %d lineup tables for %d lineups", tl.Tables, len(tl.LineupTables), len(tl.Lineups))
	}
}

func (c *statsCache) timelineNow() payload {
	c.mu.Lock()
	lp, at := c.timeline, c.genAt
	c.mu.Unlock()
	return c.timelinePayload(lp, at)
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
