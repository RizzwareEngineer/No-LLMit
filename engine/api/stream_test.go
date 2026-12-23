package api

import (
	"bufio"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"slices"
	"strings"
	"sync"
	"testing"
	"testing/synctest"
	"time"

	"github.com/rizzwareengineer/no-LLMit/engine/client"
	"github.com/rizzwareengineer/no-LLMit/engine/game"
)

func TestAChangeBetweenReadingAndWaitingWakesTheViewer(t *testing.T) {
	h := newHub()
	u := h.since(0, true, false)
	h.publishTable("tbl_a", 0, handRow(1))
	select {
	case <-u.wake:
	case <-time.After(time.Second):
		t.Fatal("viewer not woken")
	}
	if got := received(t, h.since(u.seq, false, true)); len(got) != 1 || got[0].All || got[0].Tables["tbl_a"].State.HandNumber != 1 {
		t.Errorf("after the wake: %+v", got)
	}
}

func handRow(n int) TablePayload { return TablePayload{State: GameStatePayload{HandNumber: n}} }

type sseBlock struct {
	id string
	streamFrame
}

func parseBlock(t *testing.T, block string) sseBlock {
	t.Helper()
	data, id, _ := strings.Cut(strings.TrimSuffix(block, "\n\n"), "\n")
	b := sseBlock{id: strings.TrimPrefix(id, "id: ")}
	if !strings.HasPrefix(data, "data: ") || json.Unmarshal([]byte(data[len("data: "):]), &b.streamFrame) != nil || id != "" && b.id == id {
		t.Fatalf("bad block %q", block)
	}
	return b
}

func plainOf(u update) string {
	var b strings.Builder
	for _, p := range u.parts {
		b.Write(p.plain)
	}
	return b.String()
}

func received(t *testing.T, u update) []sseBlock {
	t.Helper()
	var out []sseBlock
	for _, block := range strings.SplitAfter(plainOf(u), "\n\n") {
		if block != "" {
			out = append(out, parseBlock(t, block))
		}
	}
	return out
}

func shownRow(t *testing.T, h *hub, key string) TablePayload {
	t.Helper()
	row, ok := received(t, h.since(0, true, false))[0].Tables[key]
	if !ok {
		t.Fatalf("no row of %s", key)
	}
	return row
}

func atEveryWait(t *testing.T, h *hub, look func()) {
	go func() {
		for {
			wake := h.since(0, false, true).wake
			synctest.Wait()
			look()
			select {
			case <-wake:
			case <-t.Context().Done():
				return
			}
		}
	}()
}

type seenRow struct {
	at time.Time
	TablePayload
}

func watchRows(t *testing.T, h *hub) func(*Table) []seenRow {
	var mu sync.Mutex
	rows := map[string][]seenRow{}
	last, known := uint64(0), false
	atEveryWait(t, h, func() {
		mu.Lock()
		defer mu.Unlock()
		u := h.since(last, false, known)
		for _, b := range received(t, u) {
			for key, row := range b.Tables {
				rows[key] = append(rows[key], seenRow{time.Now(), row})
			}
		}
		last, known = u.seq, true
	})
	return func(tbl *Table) []seenRow {
		time.Sleep(time.Nanosecond)
		mu.Lock()
		defer mu.Unlock()
		return rows[tbl.cfg.key()]
	}
}

func waitsAfter(rows []seenRow, end time.Time) []time.Duration {
	var waits []time.Duration
	for i, row := range rows {
		next := end
		if i+1 < len(rows) {
			next = rows[i+1].at
		}
		waits = append(waits, next.Sub(row.at))
	}
	return waits
}

func readBlock(r *bufio.Reader) (string, error) {
	var b strings.Builder
	for {
		line, err := r.ReadString('\n')
		if err != nil {
			return b.String(), err
		}
		b.WriteString(line)
		if line == "\n" {
			return b.String(), nil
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

func TestTheRowKeepsTheAppliedMoveUntilTheNextHand(t *testing.T) {
	decide := func(client.DecisionRequest, time.Duration) (*client.LLMDecisionResponse, error) {
		r := missed("ok", "FOLD", 0)
		return &r, nil
	}
	tbl := testTable(t)
	tbl.floor.models = fakeModels{decide: decide}
	tbl.recorder = newHandRecorder(tbl.gs, tbl.id, "", 0, "", nil)
	row := func() TablePayload { return shownRow(t, tbl.floor.hub, tbl.cfg.key()) }

	seat := tbl.gs.CurrentPlayerIdx
	tbl.playTurn(tbl.waitForBudget())
	s := row()
	if s.Turn == nil || s.Turn.Move == nil || !s.Turn.Applied {
		t.Fatalf("after the move: turn %+v", s.Turn)
	}
	if p := s.Turn; p.Turn != 1 || p.PlayerIdx != seat || p.Move.Action != "FOLD" || p.Move.Reason != "because" || p.Move.At < p.StartedAt {
		t.Errorf("turn %+v, move %+v", p, p.Move)
	}
	if tbl.floor.calls != 2 {
		t.Errorf("a retried turn counted %d calls, want 2", tbl.floor.calls)
	}
	tbl.recorder = newHandRecorder(tbl.gs, tbl.id, "", 0, "", nil)
	tbl.playTurn("")
	if p := row().Turn; p.Turn != 2 {
		t.Errorf("second turn numbered %d", p.Turn)
	}
	if s.State.Players[seat].Status != "folded" {
		t.Errorf("the state does not show the fold: %+v", s.State.Players[seat])
	}

	if err := tbl.dealHand(); err != nil {
		t.Fatal(err)
	}
	if s := row(); s.Turn != nil || tbl.turns != 0 {
		t.Errorf("after the deal: turn %+v, %d turns", s.Turn, tbl.turns)
	}
}

func TestShownMoveIsTheAppliedMove(t *testing.T) {
	call := reply("CALL", 999)
	allIn := reply("ALL_IN", 0)
	illegal := missed("illegal", "RAISE", 5)
	for _, c := range []struct {
		reply                        *client.LLMDecisionResponse
		err                          error
		action, seat, reason, status string
		amount                       int
	}{
		{&call, nil, "CALL", "CALL", "because", "ok", 30},
		{&allIn, nil, "ALL_IN", "ALL_IN", "because", "ok", 1000},
		{&client.LLMDecisionResponse{Action: "RAISE", Amount: 40, Status: "ok"}, nil, "FOLD", "FOLD", "", "engine_rejected", 0},
		{&client.LLMDecisionResponse{Action: "RAISE", Amount: 80, Status: "timeout"}, nil, "FOLD", "FOLD", "", "timeout", 0},
		{&illegal, nil, "FOLD", "FOLD", "", "illegal", 0},
		{&client.LLMDecisionResponse{Action: "CALL"}, nil, "FOLD", "FOLD", "", "service_error", 0},
		{nil, errors.New("connection refused"), "FOLD", "FOLD", "", "service_error", 0},
	} {
		decide := func(client.DecisionRequest, time.Duration) (*client.LLMDecisionResponse, error) {
			if c.err != nil {
				return nil, c.err
			}
			r := *c.reply
			return &r, nil
		}
		tbl := testTable(t)
		tbl.floor.models = fakeModels{decide: decide}
		tbl.floor.pace = 1e-6
		if err := tbl.gs.ProcessAction(game.Action{Type: game.ActionRaise, Amount: 35, PlayerIdx: tbl.gs.CurrentPlayerIdx}); err != nil {
			t.Fatal(err)
		}
		tbl.recorder = newHandRecorder(tbl.gs, tbl.id, "", 0, "", nil)
		seat := tbl.gs.CurrentPlayerIdx
		tbl.playTurn("")
		row := shownRow(t, tbl.floor.hub, tbl.cfg.key())
		p := row.Turn.Move
		if p.Action != c.action || p.Amount != c.amount || p.Reason != c.reason {
			t.Errorf("%s: shown %s %d %q, want %s %d %q", c.status, p.Action, p.Amount, p.Reason, c.action, c.amount, c.reason)
		}
		if s := row.State.Players[seat]; s.LastAction != c.seat || s.LastAmount != c.amount {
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

func TestTheRowSaysWhenTheTurnBeganAndWhenTheMoveCame(t *testing.T) {
	tbl := testTable(t)
	tbl.floor.pace = 1e-6
	tbl.recorder = newHandRecorder(tbl.gs, tbl.id, "", 0, "", nil)
	var asked, answered int64
	decide := func(client.DecisionRequest, time.Duration) (*client.LLMDecisionResponse, error) {
		asked = time.Now().UnixMilli()
		time.Sleep(20 * time.Millisecond)
		answered = time.Now().UnixMilli()
		r := reply("CALL", 0)
		return &r, nil
	}
	tbl.floor.models = fakeModels{decide: decide}
	before := time.Now().UnixMilli()
	tbl.playTurn("")
	row := shownRow(t, tbl.floor.hub, tbl.cfg.key())
	if began := row.Turn.StartedAt; began < before || began > asked {
		t.Errorf("the turn began at %d, want %d to %d", began, before, asked)
	}
	if at := row.Turn.Move.At; at < answered || at > time.Now().UnixMilli() {
		t.Errorf("the move came at %d, want %d or later", at, answered)
	}
	if row.State.Pace != 1e-6 {
		t.Errorf("the row says pace %g, the table plays at 1e-6", row.State.Pace)
	}
}

func TestDealingTheProbeHandClearsTheOutageNotice(t *testing.T) {
	tbl := testTable(t)
	tbl.notice = TableNoticePayload{Kind: "outage", Message: "down"}
	if err := tbl.dealHand(); err != nil {
		t.Fatal(err)
	}
	if row := shownRow(t, tbl.floor.hub, tbl.cfg.key()); row.Notice != nil || row.State.HandNumber != tbl.gs.HandNumber || tbl.floor.hub.seq != 1 {
		t.Errorf("after %d changes hand %d shows the notice %+v, want the new hand in one change with no notice", tbl.floor.hub.seq, row.State.HandNumber, row.Notice)
	}
}

func TestStreamCapIs50PerAddress(t *testing.T) {
	h := newHub()
	h.addrs["1.2.3.4"] = 50
	h.addrs["9.9.9.9"] = 49
	srv := httptest.NewServer(fromVisitor(http.HandlerFunc(h.handleStream)))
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

func TestTheRowShowsThePromptAsSoonAsItIsKnownAndAfterTheMoveWhatWasSaved(t *testing.T) {
	const prompt = "Blinds 5/10.\n\nYou are Player 1 (BTN), 1,000 (100 BB), holding Ah Kd."
	const raw = "ACTION: call\nAMOUNT: 0\nREASON: Ace-king is too strong to fold."
	for _, c := range []struct{ name, preview string }{
		{"a prompt rendered before the reply shows while the model thinks", prompt},
		{"without a rendered prompt it shows with the move", ""},
		{"a final prompt that differs from the preview replaces it", "Blinds 5/10."},
	} {
		t.Run(c.name, func(t *testing.T) {
			var rendered client.DecisionRequest
			render := func(req client.DecisionRequest) (string, error) {
				rendered = req
				if c.preview == "" {
					return "", errors.New("no LLM service in tests")
				}
				return c.preview, nil
			}
			tbl := testTable(t)
			decide := func(req client.DecisionRequest, _ time.Duration) (*client.LLMDecisionResponse, error) {
				if req.Seat != rendered.Seat || req.Pot != rendered.Pot {
					t.Errorf("the prompt was rendered for %+v, the decision asked for %+v", rendered, req)
				}
				if turn := shownRow(t, tbl.floor.hub, tbl.cfg.key()).Turn; turn.Prompt != c.preview || turn.Move != nil || turn.Applied {
					t.Errorf("while the model thinks the row shows %+v, want the prompt %q and no move", turn, c.preview)
				}
				r := reply("CALL", 0)
				r.Reason, r.Prompt, r.Attempts = "Ace-king is too strong to fold.", prompt, []client.Attempt{{Raw: ptr(raw)}}
				return &r, nil
			}
			tbl.floor.models = fakeModels{decide: decide, render: render}
			tbl.recorder = newHandRecorder(tbl.gs, tbl.id, "", 0, "", nil)
			tbl.playTurn(tbl.waitForBudget())

			turn := shownRow(t, tbl.floor.hub, tbl.cfg.key()).Turn
			saved := tbl.recorder.prompts[len(tbl.recorder.prompts)-1]
			if turn.Prompt != prompt || !slices.Equal(turn.Move.Replies, []string{raw}) || saved.Prompt != prompt || saved.RawReply != raw {
				t.Errorf("stream %q / %q, saved %q / %q, want the prompt and the reply whole in both", turn.Prompt, turn.Move.Replies, saved.Prompt, saved.RawReply)
			}
		})
	}
}
