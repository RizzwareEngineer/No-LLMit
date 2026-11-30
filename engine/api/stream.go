package api

import (
	"cmp"
	"encoding/json"
	"log"
	"maps"
	"math/rand/v2"
	"net/http"
	"os"
	"slices"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"time"
)

const (
	ringSize          = 50
	maxStreams        = 6000
	maxStreamsPerAddr = 50
	heartbeatEvery    = 20 * time.Second
	eventWriteWait    = 10 * time.Second
	snapshotWriteWait = 60 * time.Second
	streamLifetime    = 10 * time.Minute
)

type frame struct {
	seq    uint64
	data   []byte
	packed []byte
}

type tableSnap struct {
	Key           string               `json:"key"`
	Index         int                  `json:"index"`
	StartingStack int                  `json:"startingStack"`
	Stats         json.RawMessage      `json:"stats,omitempty"`
	State         GameStatePayload     `json:"state"`
	Turn          *ServerMessage       `json:"turn"`
	TurnApplied   bool                 `json:"turnApplied"`
	Notice        *TableNoticePayload  `json:"notice"`
	ButtonCards   []ButtonCardPayload  `json:"buttonCards"`
	ButtonWinner  *ButtonWinnerPayload `json:"buttonWinner"`
	nextHandAt    time.Time
}

type hub struct {
	mu         sync.RWMutex
	seq        uint64
	ring       []frame
	tables     map[string]*tableSnap
	stats      []byte
	statsZ     []byte
	tableStats map[string]json.RawMessage
	wake       chan struct{}
	open       atomic.Int64

	addrMu sync.Mutex
	addrs  map[string]int
}

func newHub() *hub { return newHubFor(1) }

func newHubFor(n int) *hub {
	return &hub{ring: make([]frame, ringSize*max(n, 1)), tables: map[string]*tableSnap{}, tableStats: map[string]json.RawMessage{}, wake: make(chan struct{}), addrs: map[string]int{}}
}

type envelope struct {
	Table   string      `json:"table,omitempty"`
	Type    MessageType `json:"type"`
	Payload any         `json:"payload"`
}

func (h *hub) publish(table string, snap *tableSnap, statsFull []byte, msgs ...ServerMessage) {
	bodies := make([][]byte, len(msgs))
	packs := make([]packedBody, len(msgs))
	for i, m := range msgs {
		b, err := json.Marshal(envelope{table, m.Type, m.Payload})
		if err != nil {
			log.Printf("!!! Encoding %s: %v", m.Type, err)
			return
		}
		bodies[i], packs[i] = b, packBody(b)
	}
	var stats []byte
	var statsPack packedBody
	if statsFull != nil && table == "" {
		stats = append(append([]byte(`{"type":"stats","payload":`), statsFull...), '}')
		statsPack = packBody(stats)
	}
	h.mu.Lock()
	for i, b := range bodies {
		h.seq++
		h.ring[h.seq%uint64(len(h.ring))] = frame{h.seq, sseFrame(h.seq, b), packs[i].frame(h.seq)}
	}
	if snap != nil {
		h.tables[table] = snap
	}
	if statsFull != nil && table != "" {
		h.tableStats[table] = statsFull
	}
	if stats != nil {
		h.stats = sseFrame(h.seq, stats)
		h.statsZ = statsPack.frame(h.seq)
	}
	old := h.wake
	h.wake = make(chan struct{})
	h.mu.Unlock()
	close(old)
}

func sseFrame(seq uint64, body []byte) []byte {
	f := make([]byte, 0, len(body)+32)
	f = append(f, `data: {"seq":`...)
	f = strconv.AppendUint(f, seq, 10)
	if len(body) > 2 {
		f = append(f, ',')
	}
	f = append(f, body[1:]...)
	return append(f, "\n\n"...)
}

type view struct {
	seq        uint64
	frames     [][]byte
	packed     [][]byte
	snap       bool
	tables     map[string]*tableSnap
	tableStats map[string]json.RawMessage
	stats      []byte
	statsZ     []byte
	wake       <-chan struct{}
}

func (h *hub) since(last uint64, first bool) view {
	h.mu.RLock()
	defer h.mu.RUnlock()
	v := view{seq: h.seq, wake: h.wake}
	if n := uint64(len(h.ring)); !first && v.seq-last <= n {
		for s := last + 1; s <= v.seq; s++ {
			f := h.ring[s%n]
			if f.seq != s {
				v.frames, v.packed = nil, nil
				break
			}
			v.frames, v.packed = append(v.frames, f.data), append(v.packed, f.packed)
		}
		if len(v.frames) == int(v.seq-last) {
			return v
		}
	}
	v.snap, v.tables, v.tableStats, v.stats, v.statsZ = true, maps.Clone(h.tables), maps.Clone(h.tableStats), h.stats, h.statsZ
	return v
}

func (v view) snapshotFrame() ([]byte, error) {
	ids := make([]string, 0, len(v.tables))
	for id := range v.tables {
		ids = append(ids, id)
	}
	slices.SortFunc(ids, func(a, b string) int { return cmp.Or(v.tables[a].Index-v.tables[b].Index, strings.Compare(a, b)) })
	tables := make([]tableSnap, 0, len(ids))
	for _, id := range ids {
		c := *v.tables[id]
		c.Stats = v.tableStats[id]
		c.State.NextHandInMs = nextHandMs(c.nextHandAt)
		if c.Turn != nil {
			if p, ok := c.Turn.Payload.(LLMThinkingPayload); ok {
				p.ElapsedMs = int(time.Since(p.startedAt).Milliseconds())
				c.Turn = &ServerMessage{Type: c.Turn.Type, Payload: p}
			}
		}
		if c.ButtonCards == nil {
			c.ButtonCards = []ButtonCardPayload{}
		}
		tables = append(tables, c)
	}
	b := []byte(`{"type":"snapshot","payload":{"tables":{`)
	for i, c := range tables {
		key, _ := json.Marshal(ids[i])
		s, err := json.Marshal(c)
		if err != nil {
			return nil, err
		}
		if i > 0 {
			b = append(b, ',')
		}
		b = append(append(append(b, key...), ':'), s...)
	}
	return sseFrame(v.seq, append(b, "}}}"...)), nil
}

var heartbeat = []byte(": hb\n\n")

func streamLife() time.Duration {
	if s, err := strconv.ParseFloat(os.Getenv("FIXTURE_STREAM_LIFE_S"), 64); err == nil && s > 0 {
		return time.Duration(s * float64(time.Second))
	}
	return streamLifetime + rand.N(4*time.Minute)
}

func (h *hub) handleStream(w http.ResponseWriter, r *http.Request) {
	if addr := clientAddr(r); addr != "" {
		h.addrMu.Lock()
		n := h.addrs[addr]
		if n < maxStreamsPerAddr {
			h.addrs[addr] = n + 1
		}
		h.addrMu.Unlock()
		if n >= maxStreamsPerAddr {
			http.Error(w, "Too many streams from your address.", http.StatusTooManyRequests)
			return
		}
		defer func() {
			h.addrMu.Lock()
			if h.addrs[addr]--; h.addrs[addr] <= 0 {
				delete(h.addrs, addr)
			}
			h.addrMu.Unlock()
		}()
	}
	if h.open.Add(1) > maxStreams {
		h.open.Add(-1)
		http.Error(w, "Too many viewers right now.", http.StatusServiceUnavailable)
		return
	}
	defer h.open.Add(-1)

	o := &out{w: w, rc: http.NewResponseController(w), gz: acceptsGzip(r)}
	w.Header().Set("Content-Type", "text/event-stream")
	w.Header().Set("Cache-Control", "no-store")
	w.Header().Set("Vary", "Accept-Encoding")
	if o.gz {
		w.Header().Set("Content-Encoding", "gzip")
	}
	w.WriteHeader(http.StatusOK)
	rc := o.rc
	if o.gz && send(w, rc, gzipHeader, eventWriteWait) != nil {
		return
	}
	if rc.Flush() != nil {
		return
	}

	beat := time.NewTicker(heartbeatEvery)
	defer beat.Stop()
	life := time.NewTimer(streamLife())
	defer life.Stop()
	var last uint64
	for first := true; ; first = false {
		v := h.since(last, first)
		if v.snap || len(v.frames) > 0 {
			if err := v.write(o); err != nil {
				return
			}
		}
		last = v.seq
		select {
		case <-v.wake:
		case <-beat.C:
			if o.send(heartbeat, packedHeartbeat, eventWriteWait) != nil || rc.Flush() != nil {
				return
			}
		case <-life.C:
			o.end()
			return
		case <-r.Context().Done():
			return
		}
	}
}

func (v view) write(o *out) error {
	if v.snap {
		b, err := v.snapshotFrame()
		if err != nil {
			return err
		}
		if err := o.send(b, nil, snapshotWriteWait); err != nil {
			return err
		}
		if v.stats != nil {
			if err := o.send(v.stats, v.statsZ, snapshotWriteWait); err != nil {
				return err
			}
		}
	}
	for i, f := range v.frames {
		if err := o.send(f, v.packed[i], eventWriteWait); err != nil {
			return err
		}
	}
	return o.rc.Flush()
}

func send(w http.ResponseWriter, rc *http.ResponseController, b []byte, wait time.Duration) error {
	if err := rc.SetWriteDeadline(time.Now().Add(wait)); err != nil {
		return err
	}
	_, err := w.Write(b)
	return err
}
