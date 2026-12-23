package api

import (
	"encoding/json"
	"fmt"
	"log"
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
	maxStreams        = 6000
	maxStreamsPerAddr = 50
	heartbeatEvery    = 20 * time.Second
	eventWriteWait    = 10 * time.Second
	wholeWriteWait    = 60 * time.Second
	streamLifetime    = 10 * time.Minute
)

type tableRow struct {
	key   string
	index int
	seq   uint64
	body  segment
}

type statsRow struct {
	seq, before   uint64
	whole, change segment
}

type hub struct {
	mu    sync.RWMutex
	seq   uint64
	base  uint64
	rows  []tableRow
	stats statsRow
	wake  chan struct{}
	open  atomic.Int64

	addrMu sync.Mutex
	addrs  map[string]int

	life time.Duration
}

func newHub() *hub {
	return &hub{base: uint64(time.Now().UnixMilli()) * 1000, wake: make(chan struct{}), addrs: map[string]int{}}
}

func (h *hub) publishTable(key string, index int, row TablePayload) {
	b, err := json.Marshal(map[string]TablePayload{key: row})
	if err != nil {
		log.Printf("!!! Encoding %s: %v", key, err)
		return
	}
	body := deflated(b[1 : len(b)-1])
	h.change(func() {
		next := tableRow{key, index, h.seq, body}
		if i := slices.IndexFunc(h.rows, func(r tableRow) bool { return r.key == key }); i >= 0 {
			h.rows[i] = next
			return
		}
		h.rows = append(h.rows, next)
		slices.SortStableFunc(h.rows, func(a, b tableRow) int { return a.index - b.index })
	})
}

func (h *hub) publishStats(whole []byte, change any) {
	b, err := json.Marshal(change)
	if err != nil {
		log.Printf("!!! Encoding the statistics: %v", err)
		return
	}
	packedWhole, packedChange := deflated(whole), deflated(b)
	h.change(func() { h.stats = statsRow{h.seq, h.stats.seq, packedWhole, packedChange} })
}

func (h *hub) change(set func()) {
	h.mu.Lock()
	h.seq++
	set()
	old := h.wake
	h.wake = make(chan struct{})
	h.mu.Unlock()
	close(old)
}

func (h *hub) resumeFrom(lastEventID string) (uint64, bool) {
	id, err := strconv.ParseUint(strings.TrimSpace(lastEventID), 10, 64)
	if err != nil {
		return 0, false
	}
	h.mu.RLock()
	defer h.mu.RUnlock()
	if id-h.base > h.seq {
		return 0, false
	}
	return id - h.base, true
}

type update struct {
	seq   uint64
	parts []segment
	large bool
	wake  <-chan struct{}
}

func (h *hub) since(last uint64, first, known bool) update {
	h.mu.RLock()
	defer h.mu.RUnlock()
	u := update{seq: h.seq, large: !known, wake: h.wake}
	now := time.Now().UnixMilli()
	end := fmt.Sprintf("}\nid: %d\n\n", h.base+h.seq)
	stats, newStats := h.stats, h.stats.seq > 0 && (!known || h.stats.seq > last)

	var rows []segment
	for _, r := range h.rows {
		if known && r.seq <= last {
			continue
		}
		if len(rows) > 0 {
			rows = append(rows, stored(","))
		}
		rows = append(rows, r.body)
	}
	if first || len(rows) > 0 {
		all := ""
		if !known {
			all = `"all":true,`
		}
		done := "}" + end
		if newStats {
			done = "}}\n\n"
		}
		u.parts = append(u.parts, stored(fmt.Sprintf(`data: {"now":%d,%s"tables":{`, now, all)))
		u.parts = append(append(u.parts, rows...), stored(done))
	}
	if newStats {
		body := stats.change
		if !known || last < stats.before {
			body, u.large = stats.whole, true
		}
		u.parts = append(u.parts, stored(fmt.Sprintf(`data: {"now":%d,"stats":`, now)), body, stored(end))
	}
	return u
}

var heartbeat = stored(": hb\n\n")

func (h *hub) streamLife() time.Duration {
	if h.life > 0 {
		return h.life
	}
	return streamLifetime + rand.N(4*time.Minute)
}

func (h *hub) letIn(w http.ResponseWriter, r *http.Request) (leave func(), ok bool) {
	addr := clientAddr(r)
	if !h.enterFrom(addr) {
		http.Error(w, "Too many streams from your address.", http.StatusTooManyRequests)
		return nil, false
	}
	leave = func() {
		h.open.Add(-1)
		h.leaveFrom(addr)
	}
	if h.open.Add(1) > maxStreams {
		leave()
		http.Error(w, "Too many viewers right now.", http.StatusServiceUnavailable)
		return nil, false
	}
	return leave, true
}

func (h *hub) enterFrom(addr string) bool {
	if addr == "" {
		return true
	}
	h.addrMu.Lock()
	defer h.addrMu.Unlock()
	if h.addrs[addr] >= maxStreamsPerAddr {
		return false
	}
	h.addrs[addr]++
	return true
}

func (h *hub) leaveFrom(addr string) {
	if addr == "" {
		return
	}
	h.addrMu.Lock()
	defer h.addrMu.Unlock()
	if h.addrs[addr]--; h.addrs[addr] <= 0 {
		delete(h.addrs, addr)
	}
}

func (h *hub) handleStream(w http.ResponseWriter, r *http.Request) {
	leave, ok := h.letIn(w, r)
	if !ok {
		return
	}
	defer leave()

	o := &out{w: w, rc: http.NewResponseController(w), gz: acceptsGzip(r)}
	w.Header().Set("Content-Type", "text/event-stream")
	w.Header().Set("Cache-Control", "no-store")
	w.Header().Set("Vary", "Accept-Encoding")
	if o.gz {
		w.Header().Set("Content-Encoding", "gzip")
	}
	w.WriteHeader(http.StatusOK)
	if o.gz && o.write(eventWriteWait, gzipHeader) != nil || o.rc.Flush() != nil {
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
	last, known := h.resumeFrom(lastID)
	for first := true; ; first, known = false, true {
		u := h.since(last, first, known)
		if len(u.parts) > 0 {
			wait := eventWriteWait
			if u.large {
				wait = wholeWriteWait
			}
			if o.send(wait, u.parts...) != nil {
				return
			}
		}
		last = u.seq
		select {
		case <-u.wake:
		case <-beat.C:
			if o.send(eventWriteWait, heartbeat) != nil {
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
