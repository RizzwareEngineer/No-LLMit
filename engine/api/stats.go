package api

import (
	"bytes"
	"compress/gzip"
	"encoding/json"
	"log"
	"net/http"
	"slices"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"
	"unique"

	"github.com/rizzwareengineer/no-LLMit/engine/history"
	"github.com/rizzwareengineer/no-LLMit/engine/stats"
	"github.com/rizzwareengineer/no-LLMit/engine/store"
)

func (c *statsCache) recompute() {
	allStats, news := c.count()
	if !news {
		return
	}
	full, err := json.Marshal(allStats)
	if err != nil {
		log.Printf("!!! Stats: %v", err)
		return
	}
	first := c.rows == nil
	var ev any = c.changedRows(allStats)
	if first {
		ev = json.RawMessage(full)
	}
	c.hub.publishStats(full, ev)
}

func (c *statsCache) count() (s stats.Stats, news bool) {
	c.mu.Lock()
	defer c.mu.Unlock()
	if c.timeline != nil && c.counted == len(c.hands) {
		return s, false
	}
	if c.counted == 0 {
		c.builder = stats.NewBuilder()
	}
	for _, h := range c.hands[c.counted:] {
		c.builder.Add(h)
	}
	c.counted = len(c.hands)
	c.gen++
	c.genAt, c.timeline = time.Now().UTC(), sync.OnceValue(c.buildTimeline)
	s = c.builder.Stats().Rounded()
	s.GeneratedAt, s.Seated = c.genAt, c.seated
	return s, true
}

type timelineBody struct {
	tag      string
	json, gz []byte
}

func (c *statsCache) buildTimeline() timelineBody {
	c.mu.Lock()
	tl, tag := c.builder.Timeline(), statsTag(c.gen)
	tl.GeneratedAt = c.genAt
	c.mu.Unlock()
	b, err := json.Marshal(tl)
	if err != nil {
		log.Printf("!!! Stats: %v", err)
		return timelineBody{tag: tag}
	}
	var z bytes.Buffer
	w := gzip.NewWriter(&z)
	w.Write(b)
	w.Close()
	return timelineBody{tag, b, z.Bytes()}
}

const (
	statsPollEvery  = 5 * time.Minute
	statsRetryEvery = 15 * time.Second
	statsMinGap     = 2 * time.Second
)

type statsCache struct {
	saved     store.HandLoader
	pollEvery time.Duration
	minGap    time.Duration
	dirty     chan struct{}
	retryWait time.Duration

	mu       sync.Mutex
	hands    []stats.Hand
	seen     map[string]bool
	builder  *stats.Builder
	counted  int
	timeline func() timelineBody
	gen      uint64
	genAt    time.Time

	rows     map[string]sentRow
	sentTabs map[string][]byte
	hub      *hub

	seated    []string
	tableKeys []string
}

func newStatsCache(h *hub, saved store.HandLoader, tables []tableConfig) *statsCache {
	c := &statsCache{hub: h, saved: saved, dirty: make(chan struct{}, 1), pollEvery: statsPollEvery, retryWait: statsRetryEvery, minGap: statsMinGap, seen: map[string]bool{}}
	for _, cfg := range tables {
		c.tableKeys = append(c.tableKeys, cfg.key())
	}
	return c
}

func (c *statsCache) run(seated []string) {
	c.seated = seated
	loadedAt := c.loadUntilItWorks()
	poll := time.NewTicker(c.pollEvery)
	defer poll.Stop()
	for {
		c.recompute()
		time.Sleep(c.minGap)
		select {
		case <-c.dirty:
		case <-poll.C:
			loadedAt = c.loadNew(loadedAt)
		}
	}
}

func (c *statsCache) loadUntilItWorks() time.Time {
	for {
		at := time.Now()
		var hands []stats.Hand
		err := c.saved.LoadAll(func(h history.HandRecord) { hands = append(hands, stats.Project(h)) })
		if err == nil {
			c.replace(hands)
			return at
		}
		log.Printf("!!! Stats: loading hands failed: %v", err)
		time.Sleep(c.retryWait)
	}
}

func (c *statsCache) loadNew(loadedAt time.Time) time.Time {
	at := time.Now()
	if err := c.saved.LoadNew(loadedAt.Add(-time.Minute), c.add); err != nil {
		log.Printf("!!! Stats: loading new hands failed: %v", err)
		return loadedAt
	}
	return at
}

func (c *statsCache) Add(h history.HandRecord) {
	c.add(h)
	signal(c.dirty)
}

func signal(ch chan struct{}) {
	select {
	case ch <- struct{}{}:
	default:
	}
}

func (c *statsCache) add(h history.HandRecord) {
	projected := stats.Project(h)
	c.mu.Lock()
	defer c.mu.Unlock()
	c.insert(projected)
}

func (c *statsCache) replace(loaded []stats.Hand) {
	c.mu.Lock()
	defer c.mu.Unlock()
	meanwhile := c.hands
	c.hands, c.seen, c.counted = nil, map[string]bool{}, 0
	for _, h := range slices.Concat(loaded, meanwhile) {
		c.insert(h)
	}
}

func (c *statsCache) insert(h stats.Hand) {
	if c.seen[h.ID] {
		return
	}
	c.seen[h.ID] = true
	if !slices.Contains(c.tableKeys, h.TableKey.Value()) {
		h.TableKey = unique.Make("")
	}
	i := sort.Search(len(c.hands), func(i int) bool { return c.hands[i].StartedAt.After(h.StartedAt) })
	c.hands = slices.Insert(c.hands, i, h)
	if i < c.counted {
		c.counted = 0
	}
}

var bootTag = strconv.FormatInt(time.Now().UnixNano(), 36)

func statsTag(gen uint64) string { return `W/"` + bootTag + "-" + strconv.FormatUint(gen, 36) + `"` }

func (c *statsCache) handleTimeline(w http.ResponseWriter, r *http.Request) {
	c.mu.Lock()
	timeline, tag := c.timeline, statsTag(c.gen)
	c.mu.Unlock()
	if timeline == nil {
		http.Error(w, "stats are still loading", http.StatusServiceUnavailable)
		return
	}
	h := w.Header()
	h.Set("Cache-Control", "public, max-age=5, stale-while-revalidate=30")
	h.Set("Vary", "Accept-Encoding")
	if etagMatches(r.Header.Get("If-None-Match"), tag) {
		h.Set("ETag", tag)
		w.WriteHeader(http.StatusNotModified)
		return
	}
	body := timeline()
	h.Set("ETag", body.tag)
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
