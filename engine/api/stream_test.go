package api

import (
	"bufio"
	"bytes"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/rizzwareengineer/no-LLMit/engine/client"
	"github.com/rizzwareengineer/no-LLMit/engine/game"
)

func newHub() *hub { return newHubFor(1) }

func handStartMsg(n int) ServerMessage {
	return ServerMessage{Type: MsgHandStart, Payload: map[string]int{"handNumber": n}}
}

func TestPublishBetweenReadAndWaitWakes(t *testing.T) {
	h := newHub()
	v := h.since(0, true)
	h.publish("tbl_a", &tableSnap{}, nil, handStartMsg(1))
	select {
	case <-v.wake:
	case <-time.After(time.Second):
		t.Fatal("writer not woken")
	}
	if next := h.since(v.seq, false); next.snap || len(next.frames) != 1 {
		t.Errorf("after the wake: snapshot %v, %d frames", next.snap, len(next.frames))
	}
}

type wireMsg struct {
	Seq     uint64          `json:"seq"`
	Table   string          `json:"table"`
	Type    MessageType     `json:"type"`
	Payload json.RawMessage `json:"payload"`
}

func parseFrames(t *testing.T, b []byte) []wireMsg {
	t.Helper()
	var out []wireMsg
	for _, f := range strings.Split(strings.TrimSuffix(string(b), "\n\n"), "\n\n") {
		var m wireMsg
		if strings.HasPrefix(f, "id: ") && !strings.Contains(f, "\n") {
			continue
		}
		if !strings.HasPrefix(f, "data: ") || json.Unmarshal([]byte(f[len("data: "):]), &m) != nil {
			t.Fatalf("bad frame %q", f)
		}
		out = append(out, m)
	}
	return out
}

func readBlock(r *bufio.Reader) (string, error) {
	var b strings.Builder
	for {
		line, err := r.ReadString('\n')
		if err != nil {
			return b.String(), err
		}
		if line == "\n" && b.Len() > 0 {
			return b.String() + "\n", nil
		}
		if line != "\n" {
			b.WriteString(line)
		}
	}
}

func readFrame(r *bufio.Reader) (string, error) {
	for {
		f, err := readBlock(r)
		if err != nil || !strings.HasPrefix(f, "id: ") {
			return f, err
		}
	}
}

func TestStreamIsAnUncachedEventStreamRefusedPast6000Streams(t *testing.T) {
	h := newHub()
	srv := httptest.NewServer(http.HandlerFunc(h.handleStream))
	defer srv.Close()

	resp, err := http.Get(srv.URL)
	if err != nil {
		t.Fatal(err)
	}
	defer resp.Body.Close()
	if resp.StatusCode != 200 || resp.Header.Get("Content-Type") != "text/event-stream" || resp.Header.Get("Cache-Control") != "no-store" || resp.ContentLength != -1 {
		t.Fatalf("%d %v", resp.StatusCode, resp.Header)
	}
	if n := h.open.Load(); n != 1 {
		t.Errorf("open streams %d", n)
	}

	h.open.Store(6000)
	full, err := http.Get(srv.URL)
	if err != nil {
		t.Fatal(err)
	}
	full.Body.Close()
	if full.StatusCode != http.StatusServiceUnavailable {
		t.Errorf("at the cap of 6000: %d", full.StatusCode)
	}

	h.open.Store(5999)
	last, err := http.Get(srv.URL)
	if err != nil {
		t.Fatal(err)
	}
	last.Body.Close()
	if last.StatusCode != http.StatusOK {
		t.Errorf("the 6000th stream: %d, want 200", last.StatusCode)
	}
}

func TestSnapshotKeepsTheAppliedActionUntilTheNextHand(t *testing.T) {
	defer func(old func(client.DecisionRequest, time.Duration) (*client.LLMDecisionResponse, error)) {
		askLLM = old
	}(askLLM)
	askLLM = func(client.DecisionRequest, time.Duration) (*client.LLMDecisionResponse, error) {
		r := reply("FOLD", 0)
		r.Retried = true
		return &r, nil
	}
	tbl := testTable(t)
	tbl.recorder = newHandRecorder(tbl.gs, tbl.id, "", nil)
	snap := func() *tableSnap { return tbl.hub.since(0, true).tables[tbl.cfg.key()] }

	seat := tbl.gs.CurrentPlayerIdx
	tbl.playTurn(tbl.waitForBudget())
	s := snap()
	if s.Turn == nil || s.Turn.Type != MsgLLMAction || !s.TurnApplied {
		t.Fatalf("after the action: turn %+v, applied %v", s.Turn, s.TurnApplied)
	}
	if p := s.Turn.Payload.(LLMActionPayload); p.Turn != 1 || p.PlayerIdx != seat || p.Action != "FOLD" || p.Reason != "because" {
		t.Errorf("turn payload %+v", p)
	}
	if tbl.calls != 2 {
		t.Errorf("a retried turn counted %d calls, want 2", tbl.calls)
	}
	tbl.recorder = newHandRecorder(tbl.gs, tbl.id, "", nil)
	tbl.playTurn("")
	if p := snap().Turn.Payload.(LLMActionPayload); p.Turn != 2 {
		t.Errorf("second turn numbered %d", p.Turn)
	}
	if s.State.Players[seat].Status != "folded" {
		t.Errorf("the state does not show the fold: %+v", s.State.Players[seat])
	}

	if _, err := tbl.dealHand(); err != nil {
		t.Fatal(err)
	}
	if s := snap(); s.Turn != nil || s.TurnApplied || tbl.turns != 0 {
		t.Errorf("after hand_start: turn %+v, applied %v, %d turns", s.Turn, s.TurnApplied, tbl.turns)
	}
}

func TestShownMoveIsTheAppliedMove(t *testing.T) {
	defer func(old func(client.DecisionRequest, time.Duration) (*client.LLMDecisionResponse, error)) {
		askLLM = old
	}(askLLM)
	call := reply("CALL", 999)
	allIn := reply("ALL_IN", 0)
	for _, c := range []struct {
		reply                        *client.LLMDecisionResponse
		err                          error
		action, seat, reason, status string
		amount                       int
	}{
		{&call, nil, "CALL", "CALL", "because", "ok", 30},
		{&allIn, nil, "ALL_IN", "ALL-IN", "because", "ok", 1000},
		{&client.LLMDecisionResponse{Action: "RAISE", Amount: 40, Status: "ok"}, nil, "FOLD", "FOLD", "", "engine_rejected", 0},
		{&client.LLMDecisionResponse{Action: "RAISE", Amount: 80, Status: "timeout"}, nil, "FOLD", "FOLD", "", "timeout", 0},
		{&client.LLMDecisionResponse{Action: "RAISE", Amount: 5, Reason: "min-raise", Status: "illegal", Retried: true}, nil, "FOLD", "FOLD", "", "illegal", 0},
		{&client.LLMDecisionResponse{Action: "CALL"}, nil, "FOLD", "FOLD", "", "service_error", 0},
		{nil, errors.New("connection refused"), "FOLD", "FOLD", "", "service_error", 0},
	} {
		askLLM = func(client.DecisionRequest, time.Duration) (*client.LLMDecisionResponse, error) {
			if c.err != nil {
				return nil, c.err
			}
			r := *c.reply
			return &r, nil
		}
		tbl := testTable(t)
		tbl.setPace(1e-6)
		if err := tbl.gs.ProcessAction(game.Action{Type: game.ActionRaise, Amount: 35, PlayerIdx: tbl.gs.CurrentPlayerIdx}); err != nil {
			t.Fatal(err)
		}
		tbl.recorder = newHandRecorder(tbl.gs, tbl.id, "", nil)
		seat := tbl.gs.CurrentPlayerIdx
		tbl.playTurn("")
		snap := tbl.hub.since(0, true).tables[tbl.cfg.key()]
		p := snap.Turn.Payload.(LLMActionPayload)
		if p.Action != c.action || p.Amount != c.amount || p.Reason != c.reason {
			t.Errorf("%s: llm_action %s %d %q, want %s %d %q", c.status, p.Action, p.Amount, p.Reason, c.action, c.amount, c.reason)
		}
		if s := snap.State.Players[seat]; s.LastAction != c.seat || s.LastAmount != c.amount {
			t.Errorf("%s: seat %s %d, want %s %d", c.status, s.LastAction, s.LastAmount, c.seat, c.amount)
		}
		saved := tbl.recorder.record.Actions[0]
		if saved.Applied.Type != c.action || saved.Applied.Amount != c.amount {
			t.Errorf("%s: saved applied %+v", c.status, saved.Applied)
		}
		if p.Status != c.status || saved.Status != c.status || p.Retried != saved.Retried {
			t.Errorf("want %s: live %s retried %v, saved %s retried %v", c.status, p.Status, p.Retried, saved.Status, saved.Retried)
		}
	}
}

func TestDealingTheProbeHandClearsTheOutageNotice(t *testing.T) {
	tbl := testTable(t)
	tbl.notice = TableNoticePayload{Kind: "outage", Message: "down"}
	if _, err := tbl.dealHand(); err != nil {
		t.Fatal(err)
	}
	if n := tbl.hub.since(0, true).tables[tbl.cfg.key()].Notice; n != nil {
		t.Errorf("snapshot notice after hand_start: %+v", n)
	}
	if got := strings.Join(noticeKinds(tbl.hub), ","); got != "" || len(tbl.hub.since(0, false).frames) != 3 {
		t.Errorf("want a cleared table_notice before hand_start, got kinds %q", got)
	}
}

func TestStreamCapIs50PerAddress(t *testing.T) {
	h := newHub()
	h.addrs["1.2.3.4"] = 50
	h.addrs["9.9.9.9"] = 49
	srv := httptest.NewServer(http.HandlerFunc(h.handleStream))
	defer srv.Close()
	for _, c := range []struct {
		addr string
		want int
	}{{"1.2.3.4", http.StatusTooManyRequests}, {"9.9.9.9", http.StatusOK}, {"5.6.7.8", http.StatusOK}} {
		req, _ := http.NewRequest("GET", srv.URL, nil)
		req.Header.Set("X-Real-IP", c.addr)
		resp, err := http.DefaultClient.Do(req)
		if err != nil {
			t.Fatal(err)
		}
		resp.Body.Close()
		if resp.StatusCode != c.want {
			t.Errorf("%s: %d, want %d", c.addr, resp.StatusCode, c.want)
		}
	}
	waitFor(t, "the closed stream to leave the count", func() bool {
		h.addrMu.Lock()
		defer h.addrMu.Unlock()
		_, held := h.addrs["5.6.7.8"]
		return !held && h.addrs["1.2.3.4"] == 50 && h.addrs["9.9.9.9"] == 49
	})
}

func init() {
	renderPrompt = func(client.DecisionRequest) (string, error) { return "", errors.New("no LLM service in tests") }
}

func promptFrames(t *testing.T, h *hub, text string) []string {
	var types []string
	for _, f := range h.since(0, false).frames {
		var m struct {
			Type    MessageType
			Payload json.RawMessage
		}
		if err := json.Unmarshal(bytes.TrimSpace(bytes.TrimPrefix(f, []byte("data: "))), &m); err != nil {
			t.Fatal(err)
		}
		if bytes.Contains(m.Payload, []byte(text)) {
			types = append(types, string(m.Type))
		}
	}
	return types
}

func TestThePromptIsSentOnceAndTheStreamShowsWhatWasSaved(t *testing.T) {
	defer func(old func(client.DecisionRequest, time.Duration) (*client.LLMDecisionResponse, error)) {
		askLLM = old
	}(askLLM)
	defer func(old func(client.DecisionRequest) (string, error)) { renderPrompt = old }(renderPrompt)
	const prompt = "Blinds 5/10.\n\nYou are Player 1 (BTN), 1,000 (100 BB), holding Ah Kd."
	const raw = "ACTION: call\nAMOUNT: 0\nREASON: Ace-king is too strong to fold."
	for _, c := range []struct {
		name     string
		rendered bool
		promptOn MessageType
	}{
		{"a prompt rendered before the reply rides on the thinking", true, MsgLLMThinking},
		{"without a rendered prompt the action carries it", false, MsgLLMAction},
	} {
		t.Run(c.name, func(t *testing.T) {
			var asked *client.DecisionRequest
			renderPrompt = func(req client.DecisionRequest) (string, error) {
				if !c.rendered {
					return "", errors.New("no LLM service in tests")
				}
				asked = &req
				return prompt, nil
			}
			askLLM = func(req client.DecisionRequest, _ time.Duration) (*client.LLMDecisionResponse, error) {
				if asked != nil && (req.Seat != asked.Seat || req.Pot != asked.Pot) {
					t.Errorf("the prompt was rendered for %+v, the decision asked for %+v", *asked, req)
				}
				r := reply("CALL", 0)
				r.Reason, r.Prompt, r.Raw = "Ace-king is too strong to fold.", prompt, raw
				return &r, nil
			}
			tbl := testTable(t)
			tbl.recorder = newHandRecorder(tbl.gs, tbl.id, "", nil)
			tbl.playTurn(tbl.waitForBudget())

			if got := promptFrames(t, tbl.hub, "holding Ah Kd"); len(got) != 1 || got[0] != string(c.promptOn) {
				t.Errorf("frames carrying the prompt: %v, want the one %s", got, c.promptOn)
			}
			if got := promptFrames(t, tbl.hub, "Ace-king is too strong to fold"); len(got) != 1 || got[0] != string(MsgLLMAction) {
				t.Errorf("frames carrying the reply: %v, want the one llm_action", got)
			}
			p := tbl.hub.since(0, true).tables[tbl.cfg.key()].Turn.Payload.(LLMActionPayload)
			saved := tbl.recorder.prompts[len(tbl.recorder.prompts)-1]
			if p.Prompt != prompt || p.Reply != raw || saved.Prompt != p.Prompt || saved.RawReply != p.Reply {
				t.Errorf("stream %q / %q, saved %q / %q, want the prompt and the reply whole in both", p.Prompt, p.Reply, saved.Prompt, saved.RawReply)
			}
		})
	}
}
