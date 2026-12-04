package api

import (
	"bytes"
	"compress/gzip"
	"encoding/json"
	"log"
	"math"
	"sync"
	"time"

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
