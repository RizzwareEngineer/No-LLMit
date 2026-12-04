package api

import (
	"net/http"
	"strconv"
	"strings"
	"time"
)

func (c *statsCache) handle(w http.ResponseWriter, r *http.Request) { c.serve(w, r, false) }

func (c *statsCache) handleTimeline(w http.ResponseWriter, r *http.Request) { c.serve(w, r, true) }

var bootTag = strconv.FormatInt(time.Now().UnixNano(), 36)

func (c *statsCache) serve(w http.ResponseWriter, r *http.Request, timeline bool) {
	var table *Table
	key := r.URL.Query().Get("table")
	if key != "" {
		for _, t := range c.tables {
			if t.cfg.key() == key {
				table = t
			}
		}
		if table == nil {
			http.Error(w, "no such table", http.StatusNotFound)
			return
		}
	}
	c.mu.Lock()
	body, gen, at, tl := c.all, c.gen, c.genAt, c.timeline
	var lp *lazyPayload
	if table != nil && body.json != nil {
		lp = c.tableLazy(key)
	}
	c.mu.Unlock()
	if body.json == nil {
		http.Error(w, "stats are still loading", http.StatusServiceUnavailable)
		return
	}
	h := w.Header()
	h.Set("Cache-Control", "public, max-age=5, stale-while-revalidate=30")
	h.Set("Vary", "Accept-Encoding")
	tag := `W/"` + bootTag + "-" + strconv.FormatUint(gen, 36) + `"`
	h.Set("ETag", tag)
	if etagMatches(r.Header.Get("If-None-Match"), tag) {
		w.WriteHeader(http.StatusNotModified)
		return
	}
	switch {
	case table != nil:
		pair := c.tablePayloads(table, lp, at)
		body = pair[0]
		if timeline {
			body = pair[1]
		}
	case timeline:
		body = c.timelinePayload(tl, at)
	}
	h.Set("Content-Type", "application/json")
	if acceptsGzip(r) {
		h.Set("Content-Encoding", "gzip")
		w.Write(body.gz)
		return
	}
	h.Set("Content-Length", strconv.Itoa(len(body.json)))
	w.Write(body.json)
}

func etagMatches(header, tag string) bool {
	weak := strings.TrimPrefix(tag, "W/")
	for _, t := range strings.Split(header, ",") {
		t = strings.TrimSpace(t)
		if t == "*" || strings.TrimPrefix(t, "W/") == weak {
			return true
		}
	}
	return false
}
