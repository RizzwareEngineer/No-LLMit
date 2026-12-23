package api

import (
	"encoding/json"
	"math"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/rizzwareengineer/no-LLMit/engine/stats"
)

func serveTimeline(c *statsCache, header map[string]string) *httptest.ResponseRecorder {
	w := httptest.NewRecorder()
	r := httptest.NewRequest("GET", "/api/stats/timeline", nil)
	for k, v := range header {
		r.Header.Set(k, v)
	}
	c.handleTimeline(w, r)
	return w
}

func TestTheTimelineAnswersAMatchingETagWith304UntilTheGenerationChanges(t *testing.T) {
	hands := mixedHands(t, 60)
	c := scaleCache(hands[:50])
	w := serveTimeline(c, map[string]string{"Accept-Encoding": "gzip"})
	tag := w.Header().Get("ETag")
	if w.Code != http.StatusOK || !strings.HasPrefix(tag, `W/"`) {
		t.Fatalf("%d, ETag %q", w.Code, tag)
	}
	if got := w.Header().Get("Cache-Control"); got != "public, max-age=5, stale-while-revalidate=30" {
		t.Errorf("Cache-Control %q", got)
	}
	if got := w.Header().Get("Vary"); got != "Accept-Encoding" {
		t.Errorf("Vary %q", got)
	}
	for _, inm := range []string{tag, strings.TrimPrefix(tag, "W/"), `"x", ` + tag, "*"} {
		if w := serveTimeline(c, map[string]string{"Accept-Encoding": "gzip", "If-None-Match": inm}); w.Code != http.StatusNotModified || w.Body.Len() != 0 || w.Header().Get("ETag") != tag {
			t.Errorf("If-None-Match %q: %d, %d bytes", inm, w.Code, w.Body.Len())
		}
	}
	c.recompute()
	if w := serveTimeline(c, map[string]string{"If-None-Match": tag}); w.Code != http.StatusNotModified {
		t.Errorf("after an idle recompute: %d", w.Code)
	}
	h := hands[55]
	h.StartedAt = h.StartedAt.Add(time.Hour)
	c.add(h)
	c.recompute()
	if w := serveTimeline(c, map[string]string{"Accept-Encoding": "gzip", "If-None-Match": tag}); w.Code != http.StatusOK || w.Header().Get("ETag") == tag {
		t.Errorf("after a new hand: %d, ETag %q", w.Code, w.Header().Get("ETag"))
	}
}

func TestTheTimelineSendsThePlainBodyToAClientThatDoesNotAcceptGzip(t *testing.T) {
	c := scaleCache(mixedHands(t, 40))
	for _, accept := range []string{"", "identity", "gzip;q=0", "br"} {
		w := serveTimeline(c, map[string]string{"Accept-Encoding": accept})
		if w.Code != http.StatusOK || w.Header().Get("Content-Encoding") != "" || !strings.HasPrefix(w.Body.String(), "{") {
			t.Errorf("%q: %d, Content-Encoding %q, body %.20q", accept, w.Code, w.Header().Get("Content-Encoding"), w.Body.String())
		}
		if w.Header().Get("Content-Length") != strings.TrimSpace(w.Header().Get("Content-Length")) || w.Header().Get("Content-Length") == "" {
			t.Errorf("%q: no Content-Length", accept)
		}
	}
	w := serveTimeline(c, map[string]string{"Accept-Encoding": "gzip, br"})
	if w.Header().Get("Content-Encoding") != "gzip" || w.Body.Bytes()[0] != 0x1f {
		t.Errorf("gzip: Content-Encoding %q", w.Header().Get("Content-Encoding"))
	}
}

func TestTheTimelineSaysWhenItsStatsWereMade(t *testing.T) {
	before := time.Now()
	c := scaleCache(mixedHands(t, 40))
	made := func() time.Time {
		var tl stats.Timeline
		if err := json.Unmarshal(serveTimeline(c, nil).Body.Bytes(), &tl); err != nil {
			t.Fatal(err)
		}
		return tl.GeneratedAt
	}
	first := made()
	if first.Before(before) || first.After(time.Now()) {
		t.Errorf("made at %v, the stats were made after %v", first, before)
	}
	if again := made(); !again.Equal(first) {
		t.Errorf("a second request says %v, the first said %v", again, first)
	}
}

func TestRoundingLeavesNoMinusZero(t *testing.T) {
	for x, want := range map[float64]float64{-0.004: 0, 0.004: 0, -0.006: -0.01, 2.345678: 2.35} {
		if got := roundTo(x, 2); got != want || math.Signbit(got) != (want < 0) {
			t.Errorf("roundTo(%v, 2) = %v, want %v", x, got, want)
		}
	}
}

func TestATimelineStillLoadingIsNotCached(t *testing.T) {
	w := serveTimeline(newTestCache(nil), nil)
	if w.Code != http.StatusServiceUnavailable || w.Header().Get("ETag") != "" || strings.Contains(w.Header().Get("Cache-Control"), "max-age=5") {
		t.Errorf("%d, ETag %q, Cache-Control %q", w.Code, w.Header().Get("ETag"), w.Header().Get("Cache-Control"))
	}
}

func TestOnlyTheTimelineIsServedAndItTakesNoTableOption(t *testing.T) {
	routes := (&Server{}).routes(newHub(), scaleCache(mixedHands(t, 40)), Config{})
	get := func(url string) *httptest.ResponseRecorder {
		w := httptest.NewRecorder()
		routes.ServeHTTP(w, httptest.NewRequest("GET", url, nil))
		return w
	}
	for _, url := range []string{"/api/stats", "/api/stats?table=" + defaultTables[0].key()} {
		if w := get(url); w.Code != http.StatusNotFound {
			t.Errorf("%s: %d, want 404", url, w.Code)
		}
	}
	plain := get("/api/stats/timeline")
	if plain.Code != http.StatusOK {
		t.Fatalf("/api/stats/timeline: %d", plain.Code)
	}
	for _, key := range []string{defaultTables[0].key(), "no-such-table"} {
		if w := get("/api/stats/timeline?table=" + key); w.Code != http.StatusOK || w.Body.String() != plain.Body.String() {
			t.Errorf("/api/stats/timeline?table=%s: %d with %d bytes, want the plain timeline of %d bytes", key, w.Code, w.Body.Len(), plain.Body.Len())
		}
	}
}
