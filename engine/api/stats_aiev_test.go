package api

import (
	"bufio"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/rizzwareengineer/no-LLMit/engine/history"
	"github.com/rizzwareengineer/no-LLMit/engine/stats"
)

func TestAFinishedHandCarriesItsAllInEV(t *testing.T) {
	hands := statsHands(t)
	for i, h := range hands {
		if want := i >= 3; (h.AIEV != nil) != want {
			t.Errorf("hand %d: aiev %v, want stored %v", i+1, h.AIEV, want)
		}
	}
	fresh := make([]history.HandRecord, len(hands))
	for i, h := range hands {
		h.HandID, h.AIEV = fmt.Sprintf("tbl_stats_fresh-%06d", i+1), nil
		fresh[i] = h
	}
	stats.WarmAIEV(fresh, -1)
	got, _ := json.Marshal(stats.Compute(hands))
	want, _ := json.Marshal(stats.Compute(fresh))
	if string(got) != string(want) {
		t.Errorf("stats from stored all-in EV differ from stats worked out afresh")
	}
}

func coldHands(t *testing.T, prefix string, n int) []history.HandRecord {
	t.Helper()
	f, err := os.Open("../history/testdata/why_hands.jsonl")
	if err != nil {
		t.Fatal(err)
	}
	defer f.Close()
	base, err := history.ReadHands(f)
	if err != nil {
		t.Fatal(err)
	}
	start := time.Date(2026, 10, 1, 0, 0, 0, 0, time.UTC)
	out := make([]history.HandRecord, n)
	for i := range out {
		h := base[i%len(base)]
		h.HandID, h.StartedAt = fmt.Sprintf("%s-%06d", prefix, i), start.Add(time.Duration(i)*time.Minute)
		out[i] = h
	}
	return out
}

func writeHands(t *testing.T, dir string, hands []history.HandRecord) {
	t.Helper()
	var b strings.Builder
	for _, h := range hands {
		line, err := json.Marshal(h)
		if err != nil {
			t.Fatal(err)
		}
		b.Write(append(line, '\n'))
	}
	if err := os.WriteFile(filepath.Join(dir, "hands.jsonl"), []byte(b.String()), 0o644); err != nil {
		t.Fatal(err)
	}
}

func dirCache(dir string) *statsCache {
	c := newTestCache(nil)
	c.load = func(each eachHand) error { return loadHandDir(dir, each) }
	c.warmed = make(chan struct{}, 1)
	c.keep = func(rows []aievRow) error { return keepAIEVFile(filepath.Join(dir, aievFile), rows) }
	c.hub = newHub()
	return c
}

func TestStatsWarmUpWorksOutEachOldAllInOnceAndKeepsIt(t *testing.T) {
	dir := t.TempDir()
	hands := coldHands(t, "cold", 44)
	cold := 0
	for _, h := range hands {
		if stats.Project(h).NeedsEV() {
			cold++
		}
	}
	if cold != 24 {
		t.Fatalf("%d of the hands need an all-in EV, want 24", cold)
	}
	writeHands(t, dir, hands)
	c := dirCache(dir)
	go c.run()
	waitFor(t, "warm stats", func() bool {
		code, s := c.get("/api/stats")
		return code == http.StatusOK && !s.Partial
	})
	t.Run("each all-in worked out is kept once", func(t *testing.T) {
		f, err := os.Open(filepath.Join(dir, aievFile))
		if err != nil {
			t.Fatal(err)
		}
		defer f.Close()
		seen := map[string]int{}
		for sc := bufio.NewScanner(f); sc.Scan(); {
			var r aievRow
			if err := json.Unmarshal(sc.Bytes(), &r); err != nil || r.AIEV == nil {
				t.Fatalf("row %q: %v", sc.Text(), err)
			}
			seen[r.HandID]++
		}
		for _, h := range hands {
			if want := map[bool]int{true: 1}[stats.Project(h).NeedsEV()]; seen[h.HandID] != want {
				t.Errorf("%s kept %d times, want %d", h.HandID, seen[h.HandID], want)
			}
		}
	})
	t.Run("a restart reads the kept values back and works nothing out", func(t *testing.T) {
		loaded, err := collect(func(each eachHand) error { return loadHandDir(dir, each) })
		if err != nil || len(loaded) != len(hands) {
			t.Fatalf("%d hands, %v", len(loaded), err)
		}
		for _, h := range loaded {
			if stats.Project(h).NeedsEV() {
				t.Fatalf("%s still needs its all-in EV after a restart", h.HandID)
			}
		}
		again := dirCache(dir)
		again.replace(holdAll(loaded))
		again.startWarm()
		again.mu.Lock()
		warming := again.warmerOn
		again.mu.Unlock()
		if warming {
			t.Error("a restart started the warm-up again")
		}
		again.recompute()
		_, s := again.get("/api/stats")
		_, first := c.get("/api/stats")
		s.GeneratedAt, first.GeneratedAt = time.Time{}, time.Time{}
		a, _ := json.Marshal(s)
		b, _ := json.Marshal(first)
		if s.Partial || string(a) != string(b) {
			t.Errorf("restarted stats partial %v or differ from the warmed ones", s.Partial)
		}
	})
}

func TestAHandAddedDuringWarmUpThatNeedsAnAllInEVIsStillWorkedOut(t *testing.T) {
	hands := coldHands(t, "late", 22)
	c := newTestCache(nil)
	c.replace(holdAll(hands[:11]))
	c.mu.Lock()
	c.coldAt = len(c.hands)
	c.mu.Unlock()
	early := hands[11]
	early.StartedAt = hands[0].StartedAt.Add(-time.Minute)
	c.add(early)
	c.warm()
	c.mu.Lock()
	defer c.mu.Unlock()
	for _, h := range c.hands {
		if h.NeedsEV() {
			t.Errorf("%s was not worked out", h.ID)
		}
	}
}

func TestSupabaseHandsReadStoredAllInEVAndKeepNewOnes(t *testing.T) {
	var mu sync.Mutex
	var kept []string
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		mu.Lock()
		defer mu.Unlock()
		if r.Method == "POST" {
			b, _ := io.ReadAll(r.Body)
			kept = append(kept, r.URL.Path+" "+string(b))
			w.Write([]byte("1"))
			return
		}
		if r.URL.Query().Get("or") != "" {
			w.Write([]byte("[]"))
			return
		}
		w.Write([]byte(`[{"doc":{"hand_id":"a","aiev":{"0":1.5}},"aiev":null},{"doc":{"hand_id":"b"},"aiev":{"1":-2.25}},{"doc":{"hand_id":"c"},"aiev":null}]`))
	}))
	defer srv.Close()

	db := &supabaseHands{base: srv.URL, key: "k"}
	t.Run("a kept value fills a hand whose doc has none", func(t *testing.T) {
		hands, err := collect(func(each eachHand) error { return db.load(time.Time{}, each) })
		if err != nil || len(hands) != 3 || hands[0].AIEV["0"] != 1.5 || hands[1].AIEV["1"] != -2.25 || hands[2].AIEV != nil {
			t.Fatalf("%+v, %v", hands, err)
		}
	})
	t.Run("kept values go to the set_hands_aiev call", func(t *testing.T) {
		if err := db.keep([]aievRow{{"c", map[string]float64{"2": 0.5}}}); err != nil {
			t.Fatal(err)
		}
		if len(kept) != 1 || kept[0] != `/rest/v1/rpc/set_hands_aiev {"p_rows":[{"hand_id":"c","aiev":{"2":0.5}}]}` {
			t.Errorf("kept %q", kept)
		}
	})
}
