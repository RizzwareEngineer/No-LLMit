package api

import (
	"bufio"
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
	"runtime"
	"slices"
	"sort"
	"strconv"
	"strings"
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

type eachHand func(history.HandRecord)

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

type aievRow struct {
	HandID string             `json:"hand_id"`
	AIEV   map[string]float64 `json:"aiev"`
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

type batch struct {
	start   int
	hands   []stats.Hand
	evs     map[int]stats.Hand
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
		b.hands[i] = c.tag(h.Hand)
	}
	if !b.rebuild {
		for _, i := range c.evs {
			if i < b.start {
				if b.evs == nil {
					b.evs = map[int]stats.Hand{}
				}
				b.evs[i] = c.tag(c.hands[i].Hand)
			}
		}
	}
	c.evs, c.applied, c.rebuild, c.added = nil, len(c.hands), false, false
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
	if !work.rebuild && b != nil && len(work.hands) == 0 && len(work.evs) == 0 {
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
	for i, h := range work.evs {
		b.SetEV(i, h)
	}
	allStats := b.Stats()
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

	warmedUp := c.partial && !allStats.Partial
	c.partial = allStats.Partial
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
			if h := c.tag(h.Hand); h.TableKey == key {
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

type statsChange struct {
	stats.Stats
	Models     []stats.Model     `json:"models,omitempty"`
	Tables     []stats.Table     `json:"tables,omitempty"`
	ModelNames []string          `json:"model_names"`
	Changed    []json.RawMessage `json:"changed"`
}

type rowChange struct {
	stats.Model
	BBFrom   *int `json:"cumulative_bb_from,omitempty"`
	AIEVFrom *int `json:"cumulative_aiev_bb_from,omitempty"`
}

type sentRow struct {
	json     []byte
	bb, aiev [][2]float64
}

func (c *statsCache) changedRows(s stats.Stats) statsChange {
	ev := statsChange{Stats: s, ModelNames: []string{}, Changed: []json.RawMessage{}}
	rows := make(map[string]sentRow, len(s.Models))
	for _, m := range s.Models {
		r := roundModel(m)
		b, err := json.Marshal(r)
		if err != nil {
			log.Printf("!!! Stats: %v", err)
			continue
		}
		rows[m.Name] = sentRow{b, r.CumulativeBB, r.CumulativeAIEVBB}
		ev.ModelNames = append(ev.ModelNames, m.Name)
		prev, had := c.rows[m.Name]
		if had && bytes.Equal(prev.json, b) {
			continue
		}
		change := rowChange{Model: r}
		if had {
			change.CumulativeBB, change.BBFrom = curveTail(prev.bb, r.CumulativeBB)
			change.CumulativeAIEVBB, change.AIEVFrom = curveTail(prev.aiev, r.CumulativeAIEVBB)
		}
		if b, err = json.Marshal(change); err == nil {
			ev.Changed = append(ev.Changed, b)
		}
	}
	c.rows = rows
	tables := make(map[string][]byte, len(s.Tables))
	for _, t := range s.Tables {
		r := roundTable(t)
		b, err := json.Marshal(r)
		if err != nil {
			continue
		}
		tables[t.Key] = b
		if !bytes.Equal(c.sentTabs[t.Key], b) {
			ev.Tables = append(ev.Tables, r)
		}
	}
	c.sentTabs = tables
	return ev
}

func curveTail(prev, next [][2]float64) ([][2]float64, *int) {
	if len(prev) < 2 || len(next) < 2 || prev[1][0] != next[1][0] {
		return next, nil
	}
	k := 0
	for k < len(prev) && k < len(next) && prev[k] == next[k] {
		k++
	}
	return next[k:], &k
}

func roundTo(x float64, places int) float64 {
	p := math.Pow10(places)
	return math.Round(x*p)/p + 0
}

func roundPtr(x *float64, places int) *float64 {
	if x == nil {
		return nil
	}
	r := roundTo(*x, places)
	return &r
}

func roundCurve(pts [][2]float64) [][2]float64 {
	out := make([][2]float64, len(pts))
	for i, p := range pts {
		out[i] = [2]float64{p[0], roundTo(p[1], 2)}
	}
	return out
}

func roundModel(m stats.Model) stats.Model {
	m.BB100, m.AIEVBB100 = roundTo(m.BB100, 2), roundTo(m.AIEVBB100, 2)
	if m.BB100CI != nil {
		m.BB100CI = &[2]float64{roundTo(m.BB100CI[0], 2), roundTo(m.BB100CI[1], 2)}
	}
	for _, p := range []**float64{&m.VPIP, &m.PFR, &m.ThreeBet, &m.AF, &m.CBet, &m.FoldToCBet, &m.WTSD, &m.WSD, &m.FoldCheckFree, &m.MissRate} {
		*p = roundPtr(*p, 4)
	}
	pos := make(map[string]stats.Position, len(m.ByPosition))
	for k, p := range m.ByPosition {
		pos[k] = stats.Position{Hands: p.Hands, VPIP: roundPtr(p.VPIP, 4), PFR: roundPtr(p.PFR, 4), BB100: roundTo(p.BB100, 2)}
	}
	m.ByPosition = pos
	m.CumulativeBB, m.CumulativeAIEVBB = roundCurve(m.CumulativeBB), roundCurve(m.CumulativeAIEVBB)
	return m
}

func roundTable(t stats.Table) stats.Table {
	models := make([]stats.TableModel, len(t.Models))
	for i, m := range t.Models {
		m.BB100 = roundTo(m.BB100, 2)
		models[i] = m
	}
	t.Models = models
	return t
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

const aievFile = "aiev.jsonl"

type supabaseHands struct {
	base, key string
}

func (s *supabaseHands) load(since time.Time, each eachHand) error {
	return loadSupabaseHands(s.base, s.key, since, "hand_id,started_at,doc,aiev", each)
}

func (s *supabaseHands) keep(rows []aievRow) error {
	body, err := json.Marshal(map[string]any{"p_rows": rows})
	if err != nil {
		return err
	}
	req, err := http.NewRequest("POST", s.base+"/rest/v1/rpc/set_hands_aiev", bytes.NewReader(body))
	if err != nil {
		return err
	}
	req.Header.Set("Content-Type", "application/json")
	setSupabaseAuth(req, s.key)
	resp, err := (&http.Client{Timeout: 30 * time.Second}).Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	if resp.StatusCode >= 300 {
		msg, _ := io.ReadAll(io.LimitReader(resp.Body, 500))
		return fmt.Errorf("status %d: %s", resp.StatusCode, msg)
	}
	return nil
}

const supabasePage = 1000

func loadSupabaseHands(base, key string, since time.Time, cols string, each eachHand) error {
	query := "/rest/v1/hands?select=" + cols + "&order=started_at,hand_id&limit=" + fmt.Sprint(supabasePage)
	if !since.IsZero() {
		query += "&created_at=gte." + url.QueryEscape(since.UTC().Format(time.RFC3339Nano))
	}
	client := &http.Client{Timeout: 60 * time.Second}
	after := ""
	for {
		req, err := http.NewRequest("GET", base+query+after, nil)
		if err != nil {
			return err
		}
		setSupabaseAuth(req, key)
		resp, err := client.Do(req)
		if err != nil {
			return err
		}
		if resp.StatusCode >= 300 {
			msg, _ := io.ReadAll(io.LimitReader(resp.Body, 500))
			resp.Body.Close()
			return fmt.Errorf("status %d: %s", resp.StatusCode, msg)
		}
		n, lastID, lastAt, err := readHandPage(resp.Body, each)
		resp.Body.Close()
		if err != nil {
			return err
		}
		if n == 0 {
			return nil
		}
		after = "&or=" + url.QueryEscape(fmt.Sprintf(`(started_at.gt.%s,and(started_at.eq.%s,hand_id.gt.%s))`, quoteValue(lastAt), quoteValue(lastAt), quoteValue(lastID)))
	}
}

func quoteValue(v string) string {
	return `"` + strings.NewReplacer(`\`, `\\`, `"`, `\"`).Replace(v) + `"`
}

func readHandPage(r io.Reader, each eachHand) (n int, lastID, lastAt string, err error) {
	dec := json.NewDecoder(r)
	if _, err := dec.Token(); err != nil {
		return 0, "", "", err
	}
	for dec.More() {
		var row struct {
			HandID    string             `json:"hand_id"`
			StartedAt string             `json:"started_at"`
			Doc       history.HandRecord `json:"doc"`
			AIEV      map[string]float64 `json:"aiev"`
		}
		if err := dec.Decode(&row); err != nil {
			return n, lastID, lastAt, err
		}
		if row.Doc.AIEV == nil {
			row.Doc.AIEV = row.AIEV
		}
		if row.HandID == "" {
			row.HandID = row.Doc.HandID
		}
		if row.StartedAt == "" {
			row.StartedAt = row.Doc.StartedAt.UTC().Format(time.RFC3339Nano)
		}
		n, lastID, lastAt = n+1, row.HandID, row.StartedAt
		each(row.Doc)
	}
	return n, lastID, lastAt, nil
}

func loadHandDir(dir string, each eachHand) error {
	kept := map[string]map[string]float64{}
	f, err := os.Open(filepath.Join(dir, aievFile))
	if err != nil && !os.IsNotExist(err) {
		return err
	}
	if err == nil {
		scanner := bufio.NewScanner(f)
		scanner.Buffer(nil, 1<<20)
		for scanner.Scan() {
			var r aievRow
			if json.Unmarshal(scanner.Bytes(), &r) == nil && r.AIEV != nil {
				kept[r.HandID] = r.AIEV
			}
		}
		if err := scanner.Err(); err != nil {
			log.Printf("!!! Stats: reading %s: %v", aievFile, err)
		}
		f.Close()
	}
	return eachHandIn(filepath.Join(dir, "hands.jsonl"), func(h history.HandRecord) {
		if v := kept[h.HandID]; v != nil && h.AIEV == nil {
			h.AIEV = v
		}
		each(h)
	})
}

func keepAIEVFile(path string, rows []aievRow) error {
	var buf bytes.Buffer
	for _, r := range rows {
		line, err := json.Marshal(r)
		if err != nil {
			return err
		}
		buf.Write(append(line, '\n'))
	}
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		return err
	}
	f, err := os.OpenFile(path, os.O_APPEND|os.O_CREATE|os.O_WRONLY, 0o644)
	if err != nil {
		return err
	}
	defer f.Close()
	_, err = f.Write(buf.Bytes())
	return err
}

func eachHandIn(path string, each eachHand) error {
	f, err := os.Open(path)
	if os.IsNotExist(err) {
		return nil
	}
	if err != nil {
		return err
	}
	defer f.Close()
	scanner := bufio.NewScanner(f)
	scanner.Buffer(nil, 64<<20)
	for line := 1; scanner.Scan(); line++ {
		if len(bytes.TrimSpace(scanner.Bytes())) == 0 {
			continue
		}
		h, err := history.ReadHand(scanner.Bytes())
		if err != nil {
			log.Printf("!!! Skipping unreadable hand on line %d: %v", line, err)
			continue
		}
		each(h)
	}
	return scanner.Err()
}

func loadHandFile(path string) ([]history.HandRecord, error) {
	var out []history.HandRecord
	err := eachHandIn(path, func(h history.HandRecord) { out = append(out, h) })
	return out, err
}
