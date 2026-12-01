package api

import (
	"bytes"
	"compress/gzip"
	"encoding/json"
	"fmt"
	"io"
	"log"
	"math"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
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
	aievPerPass     = 8
)

type statsCache struct {
	load      func() ([]history.HandRecord, error)
	loadSince func(since time.Time) ([]history.HandRecord, error)
	pollEvery time.Duration
	loadedAt  time.Time
	dirty     chan struct{}
	retryWait time.Duration

	mu       sync.Mutex
	hands    []history.HandRecord
	seen     map[string]bool
	added    bool
	all      payload
	timeline payload
	byTable  map[string][2]payload

	warming bool
	rows    map[string][]byte
	pnl     map[string][]byte
	hub     *hub

	seated []string
	tables []*Table
}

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

func newStatsCache() *statsCache {
	c := &statsCache{dirty: make(chan struct{}, 1), retryWait: statsRetryEvery, seen: map[string]bool{}}
	if base, key := supabaseEnv(); base != "" {
		c.load = func() ([]history.HandRecord, error) { return loadSupabaseHands(base, key, time.Time{}) }
		c.loadSince = func(since time.Time) ([]history.HandRecord, error) { return loadSupabaseHands(base, key, since) }
	} else {
		path := filepath.Join(handDir(), "hands.jsonl")
		c.load = func() ([]history.HandRecord, error) { return loadHandFile(path) }
	}
	return c
}

func (c *statsCache) run() {
	every := c.pollEvery
	if every <= 0 {
		every = statsPollEvery
	}
	tick := time.NewTicker(every)
	defer tick.Stop()
	loaded, try, poll := false, true, false
	for {
		if !loaded && try {
			at := time.Now()
			if hands, err := c.load(); err != nil {
				log.Printf("!!! Stats: loading hands failed: %v", err)
			} else {
				c.replace(hands)
				loaded, c.loadedAt = true, at
			}
		} else if loaded && poll && c.loadSince != nil {
			at := time.Now()
			if hands, err := c.loadSince(c.loadedAt.Add(-time.Minute)); err != nil {
				log.Printf("!!! Stats: loading new hands failed: %v", err)
			} else {
				for _, h := range hands {
					c.add(h)
				}
				c.loadedAt = at
			}
		}
		var again <-chan time.Time
		if !loaded {
			again = time.After(c.retryWait)
		} else if more := c.recompute(); more {
			again = time.After(0)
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
	select {
	case c.dirty <- struct{}{}:
	default:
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
	c.hands = append(c.hands, history.HandRecord{})
	copy(c.hands[i+1:], c.hands[i:])
	c.hands[i] = trimHand(h)
}

func (c *statsCache) replace(loaded []history.HandRecord) {
	c.mu.Lock()
	defer c.mu.Unlock()
	old := c.hands
	c.hands, c.seen, c.added = nil, map[string]bool{}, true
	for _, src := range [][]history.HandRecord{loaded, old} {
		for _, h := range src {
			if !c.seen[h.HandID] {
				c.seen[h.HandID] = true
				c.hands = append(c.hands, trimHand(h))
			}
		}
	}
	sort.SliceStable(c.hands, func(i, j int) bool { return c.hands[i].StartedAt.Before(c.hands[j].StartedAt) })
}

func trimHand(h history.HandRecord) history.HandRecord {
	h.Deck = nil
	h.Actions = append([]history.ActionRecord(nil), h.Actions...)
	for i, a := range h.Actions {
		a.Parsed, a.PromptID, a.Player, a.Model, a.UpstreamProvider, a.PromptVersion = history.ParsedAction{}, "", "", "", "", ""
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

func (c *statsCache) recompute() (more bool) {
	c.mu.Lock()
	hands := append([]history.HandRecord(nil), c.hands...)
	added := c.added
	c.added = false
	c.mu.Unlock()

	_, remaining := stats.WarmAIEV(hands, max(aievPerPass, len(hands)/1000))

	now := time.Now().UTC()
	allStats, tl := stats.ComputeWithTimeline(hands)
	allStats.GeneratedAt, tl.GeneratedAt = now, now
	allStats.Seated = c.seated
	allStats.Scope.TableID = ""
	all := [2]payload{newPayload(allStats), newPayload(tl)}

	byTable := make(map[string][2]payload, len(c.tables))
	pnl := make(map[string][]byte, len(c.tables))
	for t, hands := range c.tableHands(hands) {
		s, tl := stats.ComputeWithTimeline(hands)
		s.GeneratedAt, tl.GeneratedAt = now, now
		s.Seated, s.Scope.TableID = t.seated, t.cfg.key()
		byTable[t.cfg.key()] = [2]payload{newPayload(s), newPayload(tl)}
		pnl[t.cfg.key()] = tablePnL(s)
	}

	c.mu.Lock()
	c.all, c.timeline, c.byTable = all[0], all[1], byTable
	c.mu.Unlock()

	warmedUp := c.warming && remaining == 0
	c.warming = remaining > 0
	if c.hub != nil && all[0].json != nil && (added || warmedUp) {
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
	return remaining > 0
}

func (c *statsCache) tableHands(hands []history.HandRecord) map[*Table][]history.HandRecord {
	byKey := map[string]*Table{}
	byBlinds := map[[2]int]*Table{}
	out := make(map[*Table][]history.HandRecord, len(c.tables))
	for _, t := range c.tables {
		byKey[t.cfg.key()] = t
		if blinds := [2]int{t.cfg.SmallBlind, t.cfg.BigBlind}; byBlinds[blinds] == nil {
			byBlinds[blinds] = t
		}
		out[t] = nil
	}
	for _, h := range hands {
		t := byKey[h.TableKey]
		if h.TableKey == "" {
			t = byBlinds[[2]int{h.Config.SmallBlind, h.Config.BigBlind}]
		}
		if t != nil {
			out[t] = append(out[t], h)
		}
	}
	return out
}

type pnlRow struct {
	Name     string  `json:"name"`
	Hands    int     `json:"hands"`
	NetChips int     `json:"net_chips"`
	BB100    float64 `json:"bb100"`
}

func tablePnL(s stats.Stats) []byte {
	rows := make([]pnlRow, len(s.Models))
	for i, m := range s.Models {
		rows[i] = pnlRow{m.Name, m.Hands, m.NetChips, math.Round(m.BB100*100) / 100}
	}
	b, _ := json.Marshal(tablePnLPayload{s.Scope.Hands, rows})
	return b
}

type tablePnLPayload struct {
	Hands  int      `json:"hands"`
	Models []pnlRow `json:"models"`
}

type statsChange struct {
	stats.Stats
	Models     []stats.Model     `json:"models,omitempty"`
	ModelNames []string          `json:"model_names"`
	Changed    []json.RawMessage `json:"changed"`
}

func (c *statsCache) changedRows(s stats.Stats) statsChange {
	ev := statsChange{Stats: s, ModelNames: []string{}, Changed: []json.RawMessage{}}
	rows := make(map[string][]byte, len(s.Models))
	for _, m := range s.Models {
		b, err := json.Marshal(m)
		if err != nil {
			log.Printf("!!! Stats: %v", err)
			continue
		}
		rows[m.Name] = b
		ev.ModelNames = append(ev.ModelNames, m.Name)
		if !bytes.Equal(c.rows[m.Name], b) {
			ev.Changed = append(ev.Changed, b)
		}
	}
	c.rows = rows
	return ev
}

func (c *statsCache) handle(w http.ResponseWriter, r *http.Request) { c.serve(w, r, false) }

func (c *statsCache) handleTimeline(w http.ResponseWriter, r *http.Request) { c.serve(w, r, true) }

func (c *statsCache) serve(w http.ResponseWriter, r *http.Request, timeline bool) {
	c.mu.Lock()
	body := c.all
	if timeline {
		body = c.timeline
	}
	byTable := c.byTable
	c.mu.Unlock()
	if key := r.URL.Query().Get("table"); key != "" {
		known := false
		for _, t := range c.tables {
			known = known || t.cfg.key() == key
		}
		if !known {
			http.Error(w, "no such table", http.StatusNotFound)
			return
		}
		pair := byTable[key]
		body = pair[0]
		if timeline {
			body = pair[1]
		}
	}
	if body.json == nil {
		http.Error(w, "stats are still loading", http.StatusServiceUnavailable)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Content-Encoding", "gzip")
	w.Write(body.gz)
}

func loadSupabaseHands(base, key string, since time.Time) ([]history.HandRecord, error) {
	query := "/rest/v1/hands?select=doc&order=started_at,hand_id"
	if !since.IsZero() {
		query += "&created_at=gte." + url.QueryEscape(since.UTC().Format(time.RFC3339Nano))
	}
	client := &http.Client{Timeout: 60 * time.Second}
	const page = 1000
	var out []history.HandRecord
	for offset := 0; ; {
		req, err := http.NewRequest("GET", base+query, nil)
		if err != nil {
			return nil, err
		}
		setSupabaseAuth(req, key)
		req.Header.Set("Range-Unit", "items")
		req.Header.Set("Range", fmt.Sprintf("%d-%d", offset, offset+page-1))
		resp, err := client.Do(req)
		if err != nil {
			return nil, err
		}
		var rows []struct {
			Doc history.HandRecord `json:"doc"`
		}
		if resp.StatusCode == http.StatusRequestedRangeNotSatisfiable {
			resp.Body.Close()
			return out, nil
		}
		if resp.StatusCode >= 300 {
			msg, _ := io.ReadAll(io.LimitReader(resp.Body, 500))
			resp.Body.Close()
			return nil, fmt.Errorf("status %d: %s", resp.StatusCode, msg)
		}
		err = json.NewDecoder(resp.Body).Decode(&rows)
		resp.Body.Close()
		if err != nil {
			return nil, err
		}
		if len(rows) == 0 {
			return out, nil
		}
		for _, r := range rows {
			out = append(out, r.Doc)
		}
		offset += len(rows)
	}
}

func loadHandFile(path string) ([]history.HandRecord, error) {
	f, err := os.Open(path)
	if os.IsNotExist(err) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	defer f.Close()
	return history.ReadHands(f)
}
