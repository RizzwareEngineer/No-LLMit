package api

import (
	"bufio"
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strconv"
	"strings"
	"testing"
	"time"
)

type sseClient struct {
	t    *testing.T
	resp *http.Response
	r    *bufio.Reader
}

func dial(t *testing.T, url, lastID string) *sseClient {
	t.Helper()
	req, _ := http.NewRequest("GET", url, nil)
	if lastID != "" {
		req.Header.Set("Last-Event-ID", lastID)
	}
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { resp.Body.Close() })
	return &sseClient{t, resp, bufio.NewReader(resp.Body)}
}

func (c *sseClient) next() (id string, m wireMsg) {
	c.t.Helper()
	f, err := readBlock(c.r)
	if err != nil {
		c.t.Fatal(err)
	}
	m = parseFrames(c.t, []byte(f))[0]
	if m.Type == MsgSnapshot || bytes.Equal(m.Payload, []byte(`{"models":[]}`)) || bytes.Equal(m.Payload, []byte(`{"models":[2]}`)) {
		return "", m
	}
	b, err := readBlock(c.r)
	if err != nil || !strings.HasPrefix(b, "id: ") {
		c.t.Fatalf("frame %s followed by %q, %v", m.Type, b, err)
	}
	return strings.TrimSpace(strings.TrimPrefix(b, "id: ")), m
}

func resumeHub(t *testing.T) (*hub, string) {
	h := newHubFor(1)
	h.publish("", nil, []byte(`{"models":[]}`), ServerMessage{Type: MsgStats, Payload: map[string]any{}})
	h.publish("tbl_a", &tableSnap{State: GameStatePayload{HandNumber: 1}}, nil, handStartMsg(1))
	srv := httptest.NewServer(http.HandlerFunc(h.handleStream))
	t.Cleanup(srv.Close)
	return h, srv.URL
}

func TestAStreamResumedOutsideTheRingGetsTheSnapshotAndStatsOnlyIfTheyChangedSinceTheLastFrameSeen(t *testing.T) {
	for _, c := range []struct {
		name          string
		statsLastSeen bool
		changed       bool
	}{{"stats unchanged while away", false, false}, {"stats changed while away", false, true}, {"stats were the last frame seen", true, false}} {
		h, url := resumeHub(t)
		cl := dial(t, url, "")
		cl.next()
		cl.next()
		h.publish("tbl_a", &tableSnap{}, nil, handStartMsg(2))
		lastID, _ := cl.next()
		if c.statsLastSeen {
			h.publish("", nil, []byte(`{"models":[3]}`), ServerMessage{Type: MsgStats, Payload: map[string]any{"changed": []any{}}})
			lastID, _ = cl.next()
		}
		cl.resp.Body.Close()
		if c.changed {
			h.publish("", nil, []byte(`{"models":[2]}`), ServerMessage{Type: MsgStats, Payload: map[string]any{"changed": []any{}}})
		}
		for i := range len(h.ring) + 5 {
			h.publish("tbl_a", &tableSnap{State: GameStatePayload{HandNumber: 10 + i}}, nil, handStartMsg(10+i))
		}
		again := dial(t, url, lastID)
		id, snap := again.next()
		if snap.Type != MsgSnapshot || id != "" {
			t.Fatalf("%s: resumed outside the ring with %s (id %q)", c.name, snap.Type, id)
		}
		h.publish("tbl_a", &tableSnap{}, nil, handStartMsg(99))
		h.publish("tbl_a", &tableSnap{}, nil, handStartMsg(100))
		b, err := readBlock(again.r)
		if err != nil {
			t.Fatal(err)
		}
		m := parseFrames(t, []byte(b))[0]
		if c.changed && (m.Type != MsgStats || string(m.Payload) != `{"models":[2]}`) {
			t.Errorf("%s: then %s %s, want the full stats", c.name, m.Type, m.Payload)
		}
		if !c.changed && m.Type != MsgHandStart {
			t.Errorf("%s: then %s %s, want the live frame without the full stats", c.name, m.Type, m.Payload)
		}
		if m.Type == MsgStats {
			if b, err = readBlock(again.r); err == nil {
				m = parseFrames(t, []byte(b))[0]
			}
		}
		if id, err := readBlock(again.r); m.Type != MsgHandStart || err != nil || !strings.HasPrefix(id, "id: ") {
			t.Errorf("%s: the live %s frame %s was followed by %q, %v; want its id", c.name, m.Type, m.Payload, id, err)
		}
	}
}

func TestNewConnectionsShareOneSnapshotEncodingWithTheirOwnClocks(t *testing.T) {
	h := newHubFor(2)
	thinking := ServerMessage{Type: MsgLLMThinking, Payload: LLMThinkingPayload{Turn: 2, BudgetMs: 45000, startedAt: time.Now().Add(-20 * time.Second)}}
	h.publish("tbl_a", &tableSnap{index: 0, State: GameStatePayload{HandNumber: 4, Players: []PlayerStatePayload{{Name: "A"}}}, Turn: &thinking, nextHandAt: time.Now().Add(9 * time.Second)}, nil, handStartMsg(4))
	h.publish("tbl_b", &tableSnap{index: 1, State: GameStatePayload{HandNumber: 7}, Notice: &TableNoticePayload{Kind: NoticeCap, Message: "cap"}, nextHandAt: time.Now().Add(-time.Second)}, nil, handStartMsg(7))

	read := func() map[string]tableSnap {
		b, err := h.since(0, true).snapshotFrame()
		if err != nil {
			t.Fatal(err)
		}
		body := bytes.TrimPrefix(b, []byte("data: "))
		var m struct {
			Payload struct{ Tables map[string]json.RawMessage }
		}
		if err := json.Unmarshal(body, &m); err != nil {
			t.Fatalf("%v in %s", err, body)
		}
		out := map[string]tableSnap{}
		for k, raw := range m.Payload.Tables {
			var s struct {
				State  GameStatePayload
				Turn   *struct{ Payload LLMThinkingPayload }
				Notice *TableNoticePayload
			}
			json.Unmarshal(raw, &s)
			ts := tableSnap{State: s.State, Notice: s.Notice}
			if s.Turn != nil {
				ts.Turn = &ServerMessage{Payload: s.Turn.Payload}
			}
			out[k] = ts
			if bytes.Contains(raw, []byte(snapSentinel)) {
				t.Errorf("%s leaks the placeholder: %s", k, raw)
			}
		}
		return out
	}
	first := read()
	a := first["tbl_a"]
	if a.Turn == nil {
		t.Fatalf("tbl_a has no turn: %+v", a)
	}
	if e, next := a.Turn.Payload.(LLMThinkingPayload).ElapsedMs, a.State.NextHandInMs; e < 20000 || next <= 8000 || next > 9000 {
		t.Errorf("elapsed %d, want at least 20000; next hand in %d, want just under 9000", e, next)
	}
	if b := first["tbl_b"]; b.State.NextHandInMs != 0 || b.State.HandNumber != 7 || b.Notice == nil || *b.Notice != (TableNoticePayload{Kind: NoticeCap, Message: "cap"}) {
		t.Errorf("tbl_b %+v", b)
	}
	h.publish("tbl_b", &tableSnap{index: 1, State: GameStatePayload{HandNumber: 8}}, nil, handStartMsg(8))
	if third := read(); third["tbl_b"].State.HandNumber != 8 {
		t.Error("a new sequence served the old snapshot")
	}
}

func TestAStreamResumedByTheLastEventIdGetsOnlyTheMissedFramesAndNothingWhenItHasTheNewest(t *testing.T) {
	h, url := resumeHub(t)
	c := dial(t, url, "")
	c.next()
	c.next()
	h.publish("tbl_a", &tableSnap{State: GameStatePayload{HandNumber: 2}}, nil, handStartMsg(2))
	lastID, _ := c.next()
	c.resp.Body.Close()
	h.publish("tbl_a", &tableSnap{State: GameStatePayload{HandNumber: 3}}, nil, handStartMsg(3))
	h.publish("", nil, []byte(`{"models":[2]}`), ServerMessage{Type: MsgStats, Payload: map[string]any{"changed": []any{}}})

	again := dial(t, url+"?lastEventId="+lastID, "")
	var got []string
	var newest string
	for range 2 {
		id, m := again.next()
		newest = id
		got = append(got, string(m.Type)+":"+strconv.FormatUint(m.Seq, 10))
		if want := strconv.FormatUint(h.base+m.Seq, 10); id != want {
			t.Errorf("%s with id %s, want %s", m.Type, id, want)
		}
	}
	if want := "hand_start:4,stats:5"; strings.Join(got, ",") != want {
		t.Errorf("resumed by the query with %v, want only the missed frames %s", got, want)
	}

	both := dial(t, url+"?lastEventId=7", lastID)
	if _, m := both.next(); m.Type != MsgHandStart || m.Seq != 4 {
		t.Errorf("header and query: first %s:%d, want the header to win with hand_start:4", m.Type, m.Seq)
	}

	for _, stale := range []string{"3", strconv.FormatUint(h.base-1000+3, 10), strconv.FormatUint(h.base+999, 10), "x"} {
		c := dial(t, url+"?lastEventId="+stale, "")
		_, snap := c.next()
		_, stats := c.next()
		if snap.Type != MsgSnapshot || stats.Type != MsgStats || string(stats.Payload) != `{"models":[2]}` {
			t.Errorf("lastEventId %s: %s then %s %s, want the snapshot and the full stats", stale, snap.Type, stats.Type, stats.Payload)
		}
		c.resp.Body.Close()
	}

	upToDate := dial(t, url, newest)
	h.publish("tbl_a", &tableSnap{State: GameStatePayload{HandNumber: 4}}, nil, handStartMsg(4))
	if _, m := upToDate.next(); m.Type != MsgHandStart || m.Seq != 6 {
		t.Errorf("resumed at the newest id %s: first %s:%d, want nothing before the next live frame hand_start:6", newest, m.Type, m.Seq)
	}
}
