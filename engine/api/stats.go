package api

import (
	"bytes"
	"compress/gzip"
	"encoding/json"
	"log"
	"math"
	"net/http"
	"path/filepath"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/rizzwareengineer/no-LLMit/engine/history"
	"github.com/rizzwareengineer/no-LLMit/engine/stats"
)

type payload struct{ json, gz []byte }

var gzipWriters = sync.Pool{New: func() any { return gzip.NewWriter(nil) }}

func newPayload(v any) payload {
	b, err := json.Marshal(v)
	if err != nil {
		log.Printf("!!! Stats: %v", err)
		return payload{}
	}
	var z bytes.Buffer
	w := gzipWriters.Get().(*gzip.Writer)
	w.Reset(&z)
	w.Write(b)
	w.Close()
	gzipWriters.Put(w)
	return payload{b, z.Bytes()}
}

type batch struct {
	start   int
	hands   []stats.Hand
	rebuild bool
	added   bool
}

func (c *statsCache) take(all bool) batch {
	c.mu.Lock()
	defer c.mu.Unlock()
	b := batch{start: c.applied, rebuild: all || c.rebuild, added: c.added}
	if b.rebuild {
		b.start = 0
	}
	b.hands = make([]stats.Hand, len(c.hands)-b.start)
	for i, h := range c.hands[b.start:] {
		b.hands[i] = c.tag(h)
	}
	c.applied, c.rebuild, c.added = len(c.hands), false, false
	return b
}

func (c *statsCache) tag(h stats.Hand) stats.Hand {
	h.TableKey = c.tableKey(h)
	return h
}

func (c *statsCache) tableKey(h stats.Hand) string {
	if h.TableKey != "" {
		for _, t := range c.tables {
			if t.cfg.key() == h.TableKey {
				return h.TableKey
			}
		}
		return ""
	}
	for _, t := range c.tables {
		if t.cfg.SmallBlind == h.SmallBlind && t.cfg.BigBlind == h.BigBlind {
			return t.cfg.key()
		}
	}
	return ""
}

func (c *statsCache) off(key string) bool {
	for _, t := range c.tables {
		if t.cfg.key() == key {
			return t.cfg.Off
		}
	}
	return false
}

func (c *statsCache) blinds(hands []stats.Hand) []int {
	out := stats.Blinds(hands)
	for _, t := range c.tables {
		out = append(out, t.cfg.BigBlind)
	}
	return out
}

func (c *statsCache) recompute() {
	work := c.take(false)
	added := work.added
	c.bmu.Lock()
	b := c.builder
	if !work.rebuild && b != nil {
		for _, h := range work.hands {
			work.rebuild = work.rebuild || !b.HasBlind(h.BigBlind)
		}
		if work.rebuild && work.start > 0 {
			work = c.take(true)
			added = added || work.added
		}
	}
	if !work.rebuild && b != nil && len(work.hands) == 0 {
		c.bmu.Unlock()
		return
	}
	hands := work.hands
	if work.rebuild || b == nil {
		b = stats.NewBuilder(c.blinds(hands)...)
		c.builder = b
	}
	for _, h := range hands {
		b.Add(h)
	}
	allStats := b.Stats()
	for i, tb := range allStats.Tables {
		allStats.Tables[i].Off = c.off(tb.Key)
	}
	pnl := make(map[string][]byte, len(c.tables))
	for _, t := range c.tables {
		pnl[t.cfg.key()] = tablePnL(b.TablePnL(t.cfg.key()))
	}
	now := time.Now().UTC()
	allStats.GeneratedAt = now
	allStats.Seated = c.seated
	all := [2]payload{newPayload(allStats)}

	c.mu.Lock()
	c.all, c.timeline = all[0], &lazyPayload{}
	c.gen++
	c.genAt, c.byTable = now, map[string]*lazyPayload{}
	c.mu.Unlock()
	c.bmu.Unlock()

	if c.hub != nil && all[0].json != nil && added {
		first := c.rows == nil
		var ev any = c.changedRows(allStats)
		if first {
			ev = json.RawMessage(all[0].json)
		}
		c.hub.publish("", nil, all[0].json, ServerMessage{Type: MsgStats, Payload: ev})
	}
	if c.hub != nil {
		for _, t := range c.tables {
			if key := t.cfg.key(); pnl[key] != nil && !bytes.Equal(pnl[key], c.pnl[key]) {
				c.hub.publish(key, nil, pnl[key], ServerMessage{Type: MsgTableStats, Payload: json.RawMessage(pnl[key])})
			}
		}
		c.pnl = pnl
	}
}

type lazyPayload struct {
	once sync.Once
	p    [2]payload
}

func (c *statsCache) timelinePayload(lp *lazyPayload, at time.Time) payload {
	if lp == nil {
		return payload{}
	}
	lp.once.Do(func() {
		c.bmu.Lock()
		tl := c.builder.Timeline()
		c.bmu.Unlock()
		tl.GeneratedAt = at
		lp.p[1] = newPayload(tl)
	})
	return lp.p[1]
}

func (c *statsCache) tableLazy(key string) *lazyPayload {
	if c.byTable == nil {
		c.byTable = map[string]*lazyPayload{}
	}
	lp := c.byTable[key]
	if lp == nil {
		lp = &lazyPayload{}
		c.byTable[key] = lp
	}
	return lp
}

func (c *statsCache) tablePayloads(t *Table, lp *lazyPayload, at time.Time) [2]payload {
	key := t.cfg.key()
	lp.once.Do(func() {
		c.mu.Lock()
		var hands []stats.Hand
		for _, h := range c.hands[:c.applied] {
			if h := c.tag(h); h.TableKey == key {
				hands = append(hands, h)
			}
		}
		c.mu.Unlock()
		s, tl := stats.ComputeHands(hands)
		s.GeneratedAt, tl.GeneratedAt = at, at
		s.Seated, s.Tables = t.seated, nil
		lp.p = [2]payload{newPayload(s), newPayload(tl)}
	})
	return lp.p
}

type pnlRow struct {
	Name     string  `json:"name"`
	Hands    int     `json:"hands"`
	NetChips int     `json:"net_chips"`
	BB100    float64 `json:"bb100"`
}

func tablePnL(hands int, models []stats.TableModel) []byte {
	rows := make([]pnlRow, len(models))
	for i, m := range models {
		rows[i] = pnlRow{m.Name, m.Hands, m.NetChips, math.Round(m.BB100*100) / 100}
	}
	b, _ := json.Marshal(tablePnLPayload{hands, rows})
	return b
}

type tablePnLPayload struct {
	Hands  int      `json:"hands"`
	Models []pnlRow `json:"models"`
}

const (
	statsPollEvery  = 5 * time.Minute
	statsRetryEvery = 15 * time.Second
	statsMinGap     = 2 * time.Second
)

type statsCache struct {
	load      func(each eachHand) error
	loadSince func(since time.Time, each eachHand) error
	pollEvery time.Duration
	minGap    time.Duration
	loadedAt  time.Time
	dirty     chan struct{}
	retryWait time.Duration

	mu       sync.Mutex
	hands    []stats.Hand
	seen     map[string]bool
	added    bool
	rebuild  bool
	applied  int
	all      payload
	timeline *lazyPayload
	gen      uint64
	genAt    time.Time
	byTable  map[string]*lazyPayload

	bmu     sync.Mutex
	builder *stats.Builder

	rows     map[string]sentRow
	sentTabs map[string][]byte
	pnl      map[string][]byte
	hub      *hub

	seated []string
	tables []*Table
}

func newStatsCache() *statsCache {
	c := &statsCache{dirty: make(chan struct{}, 1), pollEvery: statsPollEvery, retryWait: statsRetryEvery, minGap: statsMinGap, seen: map[string]bool{}}
	if base, key := supabaseEnv(); base != "" {
		c.loadSince = func(since time.Time, each eachHand) error { return loadSupabaseHands(base, key, since, each) }
		c.load = func(each eachHand) error { return c.loadSince(time.Time{}, each) }
	} else {
		path := filepath.Join(handDir(), "hands.jsonl")
		c.load = func(each eachHand) error { return eachHandIn(path, each) }
	}
	return c
}

func (c *statsCache) run() {
	tick := time.NewTicker(c.pollEvery)
	defer tick.Stop()
	loaded, try, poll := false, true, false
	var last time.Time
	for {
		if !loaded && try {
			at := time.Now()
			var hands []stats.Hand
			if err := c.load(func(h history.HandRecord) { hands = append(hands, stats.Project(h)) }); err != nil {
				log.Printf("!!! Stats: loading hands failed: %v", err)
			} else {
				c.replace(hands)
				loaded, c.loadedAt = true, at
			}
		} else if loaded && poll && c.loadSince != nil {
			at := time.Now()
			if err := c.loadSince(c.loadedAt.Add(-time.Minute), func(h history.HandRecord) { c.add(h) }); err != nil {
				log.Printf("!!! Stats: loading new hands failed: %v", err)
			} else {
				c.loadedAt = at
			}
		}
		var again <-chan time.Time
		if !loaded {
			again = time.After(c.retryWait)
		} else if wait := c.minGap - time.Since(last); wait > 0 {
			again = time.After(wait)
		} else {
			c.recompute()
			last = time.Now()
		}
		select {
		case <-tick.C:
			try, poll = false, true
		case <-c.dirty:
			try, poll = false, false
		case <-again:
			try, poll = !loaded, false
		}
	}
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
	c.added = true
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
	c.hands, c.seen, c.added, c.rebuild = nil, map[string]bool{}, true, true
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
