package api

import (
	"log"
	"path/filepath"
	"runtime"
	"slices"
	"sort"
	"sync"
	"time"

	"github.com/rizzwareengineer/no-LLMit/engine/game"
	"github.com/rizzwareengineer/no-LLMit/engine/history"
	"github.com/rizzwareengineer/no-LLMit/engine/stats"
)

const (
	statsPollEvery  = 5 * time.Minute
	statsRetryEvery = 15 * time.Second
	warmReportEvery = 10 * time.Second
	statsMinGap     = 2 * time.Second
)

type heldHand struct {
	stats.Hand
	full *history.HandRecord
}

func hold(h history.HandRecord) heldHand {
	k := heldHand{Hand: stats.Project(h)}
	if k.NeedsEV() {
		t := trimHand(h)
		k.full = &t
	}
	return k
}

type statsCache struct {
	load      func(each eachHand) error
	loadSince func(since time.Time, each eachHand) error
	pollEvery time.Duration
	minGap    time.Duration
	loadedAt  time.Time
	dirty     chan struct{}
	warmed    chan struct{}
	retryWait time.Duration
	keep      func(rows []aievRow) error

	mu       sync.Mutex
	hands    []heldHand
	seen     map[string]bool
	added    bool
	rebuild  bool
	applied  int
	evs      []int
	all      payload
	timeline *lazyPayload
	gen      uint64
	genAt    time.Time
	byTable  map[string]*lazyPayload

	bmu     sync.Mutex
	builder *stats.Builder

	partial  bool
	warmerOn bool
	coldAt   int
	rows     map[string]sentRow
	sentTabs map[string][]byte
	pnl      map[string][]byte
	hub      *hub

	seated []string
	tables []*Table
}

func newStatsCache() *statsCache {
	c := &statsCache{dirty: make(chan struct{}, 1), warmed: make(chan struct{}, 1), pollEvery: statsPollEvery, retryWait: statsRetryEvery, minGap: statsMinGap, seen: map[string]bool{}}
	if base, key := supabaseEnv(); base != "" {
		db := &supabaseHands{base: base, key: key}
		c.load = func(each eachHand) error { return db.load(time.Time{}, each) }
		c.loadSince = db.load
		c.keep = db.keep
	} else {
		dir := handDir()
		c.load = func(each eachHand) error { return loadHandDir(dir, each) }
		c.keep = func(rows []aievRow) error { return keepAIEVFile(filepath.Join(dir, aievFile), rows) }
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
			var hands []heldHand
			if err := c.load(func(h history.HandRecord) { hands = append(hands, hold(h)) }); err != nil {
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
			c.startWarm()
		}
		select {
		case <-tick.C:
			try, poll = false, true
		case <-c.dirty:
			try, poll = false, false
		case <-c.warmed:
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

func (c *statsCache) startWarm() {
	c.mu.Lock()
	defer c.mu.Unlock()
	if c.warmerOn {
		return
	}
	if _, ok := c.nextCold(); ok {
		c.warmerOn = true
		go c.warm()
	}
}

func (c *statsCache) nextCold() (history.HandRecord, bool) {
	for ; c.coldAt < len(c.hands); c.coldAt++ {
		if h := c.hands[c.coldAt]; h.full != nil && h.NeedsEV() {
			return *h.full, true
		}
	}
	return history.HandRecord{}, false
}

func (c *statsCache) setAIEV(h history.HandRecord, v map[string]float64) {
	i := c.coldAt
	if i >= len(c.hands) || c.hands[i].ID != h.HandID {
		i = sort.Search(len(c.hands), func(i int) bool { return !c.hands[i].StartedAt.Before(h.StartedAt) })
		for ; i < len(c.hands) && c.hands[i].ID != h.HandID; i++ {
		}
		if i == len(c.hands) {
			i = slices.IndexFunc(c.hands, func(k heldHand) bool { return k.ID == h.HandID })
		}
	}
	if i >= 0 {
		c.hands[i].SetEV(v)
		c.hands[i].full = nil
		c.evs = append(c.evs, i)
	}
}

func (c *statsCache) warm() {
	var rows []aievRow
	last := time.Now()
	flush := func() {
		if c.keep != nil && len(rows) > 0 {
			if err := c.keep(rows); err != nil {
				log.Printf("!!! Stats: keeping the all-in EV of %d hands failed: %v", len(rows), err)
			}
		}
		rows, last = nil, time.Now()
		if c.warmed != nil {
			signal(c.warmed)
		}
	}
	for {
		c.mu.Lock()
		h, ok := c.nextCold()
		if !ok {
			c.warmerOn = false
			c.mu.Unlock()
			flush()
			return
		}
		c.mu.Unlock()
		v := stats.AIEV(h)
		c.mu.Lock()
		c.setAIEV(h, v)
		c.mu.Unlock()
		rows = append(rows, aievRow{h.HandID, v})
		if time.Since(last) >= warmReportEvery {
			flush()
		}
		runtime.Gosched()
	}
}

func (c *statsCache) add(h history.HandRecord) {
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
	c.hands = append(c.hands, heldHand{})
	copy(c.hands[i+1:], c.hands[i:])
	c.hands[i] = hold(h)
	if c.hands[i].full != nil {
		c.coldAt = 0
	}
}

func (c *statsCache) replace(loaded []heldHand) {
	c.mu.Lock()
	defer c.mu.Unlock()
	old := c.hands
	c.hands, c.seen, c.added, c.coldAt, c.rebuild = nil, map[string]bool{}, true, 0, true
	for _, src := range [][]heldHand{loaded, old} {
		for _, h := range src {
			if !c.seen[h.ID] {
				c.seen[h.ID] = true
				c.hands = append(c.hands, h)
			}
		}
	}
	sort.SliceStable(c.hands, func(i, j int) bool { return c.hands[i].StartedAt.Before(c.hands[j].StartedAt) })
}

func trimHand(h history.HandRecord) history.HandRecord {
	h.Deck = nil
	h.Actions = append([]history.ActionRecord(nil), h.Actions...)
	for i, a := range h.Actions {
		a.Parsed, a.PromptID, a.Player, a.Model, a.UpstreamProvider, a.PromptVersion = nil, "", "", "", "", ""
		a.Attempts, a.Error, a.FallbackReason, a.ModelRequested = nil, nil, nil, nil
		legal := a.LegalActions
		a.LegalActions = nil
		for _, l := range legal {
			if l.Type == "CHECK" {
				a.LegalActions = checkLegal
			}
		}
		h.Actions[i] = a
	}
	return h
}

var checkLegal = []game.LLMValidAction{{Type: "CHECK"}}
