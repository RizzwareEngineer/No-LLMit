package api

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

func serveWith(c *statsCache, url string, header map[string]string) *httptest.ResponseRecorder {
	w := httptest.NewRecorder()
	r := httptest.NewRequest("GET", url, nil)
	for k, v := range header {
		r.Header.Set(k, v)
	}
	c.serve(w, r, strings.Contains(url, "timeline"))
	return w
}

func TestStatsAnswerAMatchingETagWith304UntilTheGenerationChanges(t *testing.T) {
	hands := mixedHands(t, 60)
	c := scaleCache(hands[:50])
	urls := []string{"/api/stats", "/api/stats/timeline", "/api/stats?table=" + defaultTables[0].key(), "/api/stats/timeline?table=" + defaultTables[0].key()}
	tags := map[string]string{}
	for _, url := range urls {
		w := serveWith(c, url, map[string]string{"Accept-Encoding": "gzip"})
		tag := w.Header().Get("ETag")
		if w.Code != http.StatusOK || !strings.HasPrefix(tag, `W/"`) {
			t.Fatalf("%s: %d, ETag %q", url, w.Code, tag)
		}
		if got := w.Header().Get("Cache-Control"); got != "public, max-age=5, stale-while-revalidate=30" {
			t.Errorf("%s: Cache-Control %q", url, got)
		}
		if got := w.Header().Get("Vary"); got != "Accept-Encoding" {
			t.Errorf("%s: Vary %q", url, got)
		}
		tags[url] = tag
		for _, inm := range []string{tag, strings.TrimPrefix(tag, "W/"), `"x", ` + tag, "*"} {
			if w := serveWith(c, url, map[string]string{"Accept-Encoding": "gzip", "If-None-Match": inm}); w.Code != http.StatusNotModified || w.Body.Len() != 0 || w.Header().Get("ETag") != tag {
				t.Errorf("%s with If-None-Match %q: %d, %d bytes", url, inm, w.Code, w.Body.Len())
			}
		}
	}
	c.recompute()
	for _, url := range urls {
		if w := serveWith(c, url, map[string]string{"If-None-Match": tags[url]}); w.Code != http.StatusNotModified {
			t.Errorf("%s after an idle recompute: %d", url, w.Code)
		}
	}
	h := hands[55]
	h.StartedAt = h.StartedAt.Add(time.Hour)
	c.add(h)
	c.recompute()
	for _, url := range urls {
		w := serveWith(c, url, map[string]string{"Accept-Encoding": "gzip", "If-None-Match": tags[url]})
		if w.Code != http.StatusOK || w.Header().Get("ETag") == tags[url] {
			t.Errorf("%s after a new hand: %d, ETag %q", url, w.Code, w.Header().Get("ETag"))
		}
	}
}

func TestStatsSendThePlainBodyToAClientThatDoesNotAcceptGzip(t *testing.T) {
	c := scaleCache(mixedHands(t, 40))
	for _, url := range []string{"/api/stats", "/api/stats/timeline", "/api/stats?table=" + defaultTables[1].key()} {
		for _, accept := range []string{"", "identity", "gzip;q=0", "br"} {
			w := serveWith(c, url, map[string]string{"Accept-Encoding": accept})
			if w.Code != http.StatusOK || w.Header().Get("Content-Encoding") != "" || !strings.HasPrefix(w.Body.String(), "{") {
				t.Errorf("%s with %q: %d, Content-Encoding %q, body %.20q", url, accept, w.Code, w.Header().Get("Content-Encoding"), w.Body.String())
			}
			if w.Header().Get("Content-Length") != strings.TrimSpace(w.Header().Get("Content-Length")) || w.Header().Get("Content-Length") == "" {
				t.Errorf("%s with %q: no Content-Length", url, accept)
			}
		}
		w := serveWith(c, url, map[string]string{"Accept-Encoding": "gzip, br"})
		if w.Header().Get("Content-Encoding") != "gzip" || w.Body.Bytes()[0] != 0x1f {
			t.Errorf("%s with gzip: Content-Encoding %q", url, w.Header().Get("Content-Encoding"))
		}
	}
}

func TestStatsStillLoadingAreNotCached(t *testing.T) {
	c := newTestCache(nil)
	w := serveWith(c, "/api/stats", nil)
	if w.Code != http.StatusServiceUnavailable || w.Header().Get("ETag") != "" || strings.Contains(w.Header().Get("Cache-Control"), "max-age=5") {
		t.Errorf("%d, ETag %q, Cache-Control %q", w.Code, w.Header().Get("ETag"), w.Header().Get("Cache-Control"))
	}
}
