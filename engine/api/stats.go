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

type payload struct{ json, gz []byte }

func newPayload(v any) payload {
	b, err := json.Marshal(v)
	if err != nil {
		log.Printf("!!! Stats: %v", err)
		return payload{}
	}
	var z bytes.Buffer
	w := gzip.NewWriter(&z)
	w.Write(b)
	w.Close()
	return payload{b, z.Bytes()}
}

type batch struct {
	start   int
	hands   []stats.Hand
	rebuild bool
}

func (c *statsCache) take() batch {
	c.mu.Lock()
	defer c.mu.Unlock()
	b := batch{start: c.applied, rebuild: c.rebuild}
	if b.rebuild {
		b.start = 0
	}
	b.hands = make([]stats.Hand, len(c.hands)-b.start)
	for i, h := range c.hands[b.start:] {
		b.hands[i] = c.tag(h)
	}
	c.applied, c.rebuild = len(c.hands), false
	return b
}

func (c *statsCache) tag(h stats.Hand) stats.Hand {
	if !slices.Contains(c.tableKeys, h.TableKey.Value()) {
		h.TableKey = unique.Make("")
	}
	return h
}

func (c *statsCache) recompute() {
	work := c.take()
	c.bmu.Lock()
	b := c.builder
	if !work.rebuild && b != nil && len(work.hands) == 0 {
		c.bmu.Unlock()
		return
	}
	if work.rebuild || b == nil {
		b = stats.NewBuilder()
		c.builder = b
	}
	for _, h := range work.hands {
		b.Add(h)
	}
	allStats := b.Stats().Rounded()
	now := time.Now().UTC()
	allStats.GeneratedAt = now
	allStats.Seated = c.seated

	c.mu.Lock()
	c.gen++
	c.genAt, c.timeline = now, &timelineBody{}
	c.mu.Unlock()
	c.bmu.Unlock()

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

type timelineBody struct {
	once sync.Once
	tag  string
	payload
}

func (c *statsCache) build(body *timelineBody) {
	c.bmu.Lock()
	tl := c.builder.Timeline()
	tl.GeneratedAt, body.tag = c.genAt, statsTag(c.gen)
	c.bmu.Unlock()
	body.payload = newPayload(tl)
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
	rebuild  bool
	applied  int
	timeline *timelineBody
	gen      uint64
	genAt    time.Time

	bmu     sync.Mutex
	builder *stats.Builder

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
	if c.seen[h.HandID] {
		return
	}
	c.seen[h.HandID] = true
	i := sort.Search(len(c.hands), func(i int) bool { return c.hands[i].StartedAt.After(h.StartedAt) })
	if i < len(c.hands) {
		c.rebuild = true
	}
	c.hands = append(c.hands, stats.Hand{})
	copy(c.hands[i+1:], c.hands[i:])
	c.hands[i] = projected
}

func (c *statsCache) replace(loaded []stats.Hand) {
	c.mu.Lock()
	defer c.mu.Unlock()
	old := c.hands
	c.hands, c.seen, c.rebuild = nil, map[string]bool{}, true
	for _, src := range [][]stats.Hand{loaded, old} {
		for _, h := range src {
			if !c.seen[h.ID] {
				c.seen[h.ID] = true
				c.hands = append(c.hands, h)
			}
		}
	}
	sort.SliceStable(c.hands, func(i, j int) bool { return c.hands[i].StartedAt.Before(c.hands[j].StartedAt) })
}

var bootTag = strconv.FormatInt(time.Now().UnixNano(), 36)

func statsTag(gen uint64) string { return `W/"` + bootTag + "-" + strconv.FormatUint(gen, 36) + `"` }

func (c *statsCache) handleTimeline(w http.ResponseWriter, r *http.Request) {
	c.mu.Lock()
	body, tag := c.timeline, statsTag(c.gen)
	c.mu.Unlock()
	if body == nil {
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
	body.once.Do(func() { c.build(body) })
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
