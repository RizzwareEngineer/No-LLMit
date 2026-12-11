package api

import (
	"bytes"
	"cmp"
	"encoding/json"
	"log"
	"maps"
	"math/rand/v2"
	"net/http"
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
	wire   []byte
	packed []byte
}

type tableSnap struct {
	Off           bool                 `json:"off,omitempty"`
	StartingStack int                  `json:"startingStack"`
	Stats         json.RawMessage      `json:"stats,omitempty"`
	State         GameStatePayload     `json:"state"`
	Turn          *ServerMessage       `json:"turn"`
	TurnApplied   bool                 `json:"turnApplied"`
	Notice        *TableNoticePayload  `json:"notice"`
	ButtonCards   []ButtonCardPayload  `json:"buttonCards"`
	ButtonWinner  *ButtonWinnerPayload `json:"buttonWinner"`
	nextHandAt    time.Time
	index         int
}

type hub struct {
	mu         sync.RWMutex
	seq        uint64
	base       uint64
	ver        uint64
	ring       []frame
	tables     map[string]*tableSnap
	stats      []byte
	statsZ     []byte
	statsSeq   uint64
	tableStats map[string]json.RawMessage
	wake       chan struct{}
	open       atomic.Int64

	snapMu sync.Mutex
	snapT  *snapTemplate

	addrMu sync.Mutex
	addrs  map[string]int

	life time.Duration
}

func newHubFor(n int) *hub {
	return &hub{ring: make([]frame, ringSize*max(n, 1)), base: uint64(time.Now().UnixMilli()) * 1000, tables: map[string]*tableSnap{}, tableStats: map[string]json.RawMessage{}, wake: make(chan struct{}), addrs: map[string]int{}}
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
		data, id := sseFrame(h.seq, b), idBlock(h.base+h.seq)
		h.ring[h.seq%uint64(len(h.ring))] = frame{h.seq, data, append(append([]byte{}, data...), id...), append(append(packs[i].frame(h.seq), storedSeg(id)...), syncMark...)}
	}
	h.ver++
	if snap != nil {
		h.tables[table] = snap
	}
	if statsFull != nil && table != "" {
		h.tableStats[table] = statsFull
	}
	if stats != nil {
		h.stats = sseFrame(h.seq, stats)
		h.statsZ = statsPack.frame(h.seq)
		h.statsSeq = h.seq
	}
	old := h.wake
	h.wake = make(chan struct{})
	h.mu.Unlock()
	close(old)
}

var syncMark = []byte{0, 0, 0, 0xff, 0xff}

func idBlock(id uint64) []byte {
	return append(strconv.AppendUint([]byte("id: "), id, 10), "\n\n"...)
}

func (h *hub) resumeFrom(lastEventID string) (uint64, bool) {
	id, err := strconv.ParseUint(strings.TrimSpace(lastEventID), 10, 64)
	if err != nil || id < h.base {
		return 0, false
	}
	h.mu.RLock()
	defer h.mu.RUnlock()
	if id-h.base > h.seq {
		return 0, false
	}
	return id - h.base, true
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
	ver        uint64
	frames     [][]byte
	wire       [][]byte
	packed     [][]byte
	snap       bool
	tables     map[string]*tableSnap
	tableStats map[string]json.RawMessage
	stats      []byte
	statsZ     []byte
	statsSeq   uint64
	wake       <-chan struct{}
	h          *hub
}

func (h *hub) since(last uint64, first bool) view {
	h.mu.RLock()
	defer h.mu.RUnlock()
	v := view{seq: h.seq, ver: h.ver, wake: h.wake, h: h}
	if n := uint64(len(h.ring)); !first && v.seq-last <= n {
		for s := last + 1; s <= v.seq; s++ {
			f := h.ring[s%n]
			if f.seq != s {
				v.frames, v.wire, v.packed = nil, nil, nil
				break
			}
			v.frames, v.wire, v.packed = append(v.frames, f.data), append(v.wire, f.wire), append(v.packed, f.packed)
		}
		if len(v.frames) == int(v.seq-last) {
			return v
		}
	}
	v.frames, v.wire, v.packed = nil, nil, nil
	v.snap, v.tables, v.tableStats, v.stats, v.statsZ, v.statsSeq = true, maps.Clone(h.tables), maps.Clone(h.tableStats), h.stats, h.statsZ, h.statsSeq
	return v
}

type snapTemplate struct {
	ver   uint64
	parts [][]byte
	next  []time.Time
	start []time.Time
}

const snapSentinel = "987654321987"

var (
	nextSentinel    = []byte(`,"nextHandInMs":` + snapSentinel)
	elapsedSentinel = []byte(`"elapsedMs":` + snapSentinel)
)

func (v view) template() (*snapTemplate, error) {
	if v.h != nil {
		v.h.snapMu.Lock()
		defer v.h.snapMu.Unlock()
		if t := v.h.snapT; t != nil && t.ver == v.ver {
			return t, nil
		}
	}
	sentinel, _ := strconv.Atoi(snapSentinel)
	ids := make([]string, 0, len(v.tables))
	for id := range v.tables {
		ids = append(ids, id)
	}
	slices.SortFunc(ids, func(a, b string) int { return cmp.Or(v.tables[a].index-v.tables[b].index, strings.Compare(a, b)) })
	t := &snapTemplate{ver: v.ver, parts: make([][]byte, len(ids)), next: make([]time.Time, len(ids)), start: make([]time.Time, len(ids))}
	for i, id := range ids {
		c := *v.tables[id]
		c.Stats = v.tableStats[id]
		c.State.NextHandInMs = 0
		if !c.nextHandAt.IsZero() {
			c.State.NextHandInMs, t.next[i] = sentinel, c.nextHandAt
		}
		if c.Turn != nil {
			if p, ok := c.Turn.Payload.(LLMThinkingPayload); ok {
				p.ElapsedMs, t.start[i] = sentinel, p.startedAt
				c.Turn = &ServerMessage{Type: c.Turn.Type, Payload: p}
			}
		}
		if c.ButtonCards == nil {
			c.ButtonCards = []ButtonCardPayload{}
		}
		key, _ := json.Marshal(id)
		b, err := json.Marshal(c)
		if err != nil {
			return nil, err
		}
		t.parts[i] = append(append(key, ':'), b...)
	}
	if v.h != nil {
		v.h.snapT = t
	}
	return t, nil
}

func (v view) snapshotFrame() ([]byte, error) {
	t, err := v.template()
	if err != nil {
		return nil, err
	}
	b := []byte(`{"type":"snapshot","payload":{"tables":{`)
	for i, part := range t.parts {
		if i > 0 {
			b = append(b, ',')
		}
		if !t.next[i].IsZero() {
			ms := nextHandMs(t.next[i])
			with := []byte{}
			if ms != 0 {
				with = strconv.AppendInt([]byte(`,"nextHandInMs":`), int64(ms), 10)
			}
			part = bytes.Replace(part, nextSentinel, with, 1)
		}
		if !t.start[i].IsZero() {
			part = bytes.Replace(part, elapsedSentinel, strconv.AppendInt([]byte(`"elapsedMs":`), time.Since(t.start[i]).Milliseconds(), 10), 1)
		}
		b = append(b, part...)
	}
	return sseFrame(v.seq, append(b, "}}}"...)), nil
}

var heartbeat = []byte(": hb\n\n")

func (h *hub) streamLife() time.Duration {
	if h.life > 0 {
		return h.life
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
	life := time.NewTimer(h.streamLife())
	defer life.Stop()
	lastID := r.Header.Get("Last-Event-ID")
	if lastID == "" {
		lastID = r.URL.Query().Get("lastEventId")
	}
	last, resumed := h.resumeFrom(lastID)
	for first := !resumed; ; first = false {
		v := h.since(last, first)
		if resumed && v.snap && v.statsSeq <= last {
			v.stats, v.statsZ = nil, nil
		}
		resumed = false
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
	for i, f := range v.wire {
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
