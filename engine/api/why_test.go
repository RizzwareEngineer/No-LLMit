package api

import (
	"encoding/json"
	"fmt"
	"os"
	"slices"
	"strings"
	"testing"

	"github.com/rizzwareengineer/no-LLMit/engine/history"
)

func whyRecords(t *testing.T) []history.HandRecord {
	t.Helper()
	f, err := os.Open("../history/testdata/why_hands.jsonl")
	if err != nil {
		t.Fatal(err)
	}
	defer f.Close()
	hands, err := history.ReadHands(f)
	if err != nil {
		t.Fatal(err)
	}
	if len(hands) != 6 {
		t.Fatalf("%d records, want 6", len(hands))
	}
	return hands
}

func cloneRecord(t *testing.T, r history.HandRecord) history.HandRecord {
	t.Helper()
	b, _ := json.Marshal(r)
	var out history.HandRecord
	if err := json.Unmarshal(b, &out); err != nil {
		t.Fatal(err)
	}
	return out
}

type whyFrame struct {
	Seq     int             `json:"seq"`
	Table   string          `json:"table"`
	Type    MessageType     `json:"type"`
	Payload json.RawMessage `json:"payload"`
}

func replayed(t *testing.T, r history.HandRecord) []whyFrame {
	t.Helper()
	raw, err := ReplayHand(r)
	if err != nil {
		t.Fatal(err)
	}
	frames := make([]whyFrame, len(raw))
	for i, b := range raw {
		if err := json.Unmarshal(b, &frames[i]); err != nil {
			t.Fatal(err)
		}
	}
	return frames
}

func readPayload[T any](t *testing.T, f whyFrame) T {
	t.Helper()
	var p T
	if err := json.Unmarshal(f.Payload, &p); err != nil {
		t.Fatal(err)
	}
	return p
}

func actedAt(t *testing.T, frames []whyFrame, n int) int {
	t.Helper()
	i := slices.IndexFunc(frames, func(f whyFrame) bool {
		return f.Type == MsgLLMAction && readPayload[LLMActionPayload](t, f).Turn == n
	})
	if i < 0 {
		t.Fatalf("no message for decision %d", n)
	}
	return i
}

func whyRecord(t *testing.T, hand int) history.HandRecord {
	t.Helper()
	rs := whyRecords(t)
	i := slices.IndexFunc(rs, func(r history.HandRecord) bool { return r.HandNumber == hand })
	if i < 0 {
		t.Fatalf("no record of hand %d", hand)
	}
	return rs[i]
}

func TestReplayHandReplaysEveryRecordToItsNet(t *testing.T) {
	for _, r := range whyRecords(t) {
		frames := replayed(t, r)
		last := readPayload[GameStatePayload](t, frames[len(frames)-1])
		if last.Street != "complete" {
			t.Fatalf("hand %d: the last state is on the %s", r.HandNumber, last.Street)
		}
		for _, s := range r.Seats {
			got, want := last.Players[s.Seat].Stack-s.StackStart, r.Result.Net[fmt.Sprint(s.Seat)]
			if got != want {
				t.Fatalf("hand %d seat %d: net %d, record %d", r.HandNumber, s.Seat, got, want)
			}
			if n := last.Players[s.Seat].HandNet; n == nil || *n != want {
				t.Fatalf("hand %d seat %d: shown hand net %v, record %d", r.HandNumber, s.Seat, n, want)
			}
		}
		if !slices.Equal(last.CommunityCards, r.Board) {
			t.Fatalf("hand %d: board %v, record %v", r.HandNumber, last.CommunityCards, r.Board)
		}
	}
}

func TestReplayHandSendsTheLiveMessagesInOrder(t *testing.T) {
	for _, r := range whyRecords(t) {
		frames := replayed(t, r)
		for i, f := range frames {
			if f.Seq != i+1 || f.Table != fmt.Sprintf("why-%d", r.HandNumber) {
				t.Fatalf("frame %d: seq %d table %q", i, f.Seq, f.Table)
			}
		}
		if frames[0].Type != MsgHandStart || frames[1].Type != MsgGameState {
			t.Fatalf("starts %s %s", frames[0].Type, frames[1].Type)
		}
		n := 0
		for i, f := range frames {
			if f.Type != MsgLLMAction {
				continue
			}
			a, said := r.Actions[n], readPayload[LLMActionPayload](t, f)
			n++
			if frames[i-1].Type != MsgLLMThinking || frames[i+1].Type != MsgGameState {
				t.Fatalf("hand %d decision %d is between %s and %s", r.HandNumber, n, frames[i-1].Type, frames[i+1].Type)
			}
			if thinking := readPayload[LLMThinkingPayload](t, frames[i-1]); thinking.Turn != n || thinking.PlayerIdx != a.Seat {
				t.Fatalf("hand %d decision %d: thinking %+v", r.HandNumber, n, thinking)
			}
			if said.Turn != n || said.PlayerIdx != a.Seat || said.PlayerName != a.Player || said.Status != a.Status {
				t.Fatalf("hand %d decision %d: %+v", r.HandNumber, n, said)
			}
			if !calledAllIn(a) && (said.Action != a.Applied.Type || said.Amount != a.Applied.Amount) {
				t.Fatalf("hand %d decision %d shows %s %d, the record says %v", r.HandNumber, n, said.Action, said.Amount, a.Applied)
			}
		}
		if n != len(r.Actions) {
			t.Fatalf("hand %d: %d decisions, the record has %d", r.HandNumber, n, len(r.Actions))
		}
	}
}

func TestReplayHandShowsAnAllInThatPlayedAsACall(t *testing.T) {
	r := whyRecord(t, 29)
	a := r.Actions[15]
	if a.Parsed.Action != "ALL_IN" || a.Applied != (history.AppliedAction{Type: "CALL", Amount: 1205}) {
		t.Fatalf("the record says %+v, played as %+v", a.Parsed, a.Applied)
	}
	frames := replayed(t, r)
	i := actedAt(t, frames, 16)
	if said := readPayload[LLMActionPayload](t, frames[i]); said.Action != "ALL_IN" || said.Amount != 0 || said.Reason != a.Parsed.Reason {
		t.Fatalf("the message says %+v", said)
	}
	for _, f := range frames[i+1:] {
		if p := readPayload[GameStatePayload](t, f).Players[a.Seat]; p.LastAction != "ALL-IN" || p.LastAmount != 0 || p.Status != "active" {
			t.Fatalf("the seat shows %+v", p)
		}
	}
}

func TestReplayHandShowsTheAllInOnlyWhileTheCallIsTheSeatsLastMove(t *testing.T) {
	r := whyRecord(t, 31)
	const n = 3
	seat := r.Actions[n-1].Seat
	plain := replayed(t, r)
	r.Actions[n-1].Parsed.Action = "ALL_IN"
	frames := replayed(t, r)
	from := actedAt(t, frames, n)
	next := slices.IndexFunc(r.Actions[n:], func(a history.ActionRecord) bool { return a.Seat == seat })
	if next < 0 {
		t.Fatal("the seat does not act again, so the hand proves nothing")
	}
	until := actedAt(t, frames, r.Actions[n+next].N)
	marked := 0
	for i, f := range frames {
		if f.Type != MsgGameState {
			continue
		}
		got, was := readPayload[GameStatePayload](t, f).Players[seat], readPayload[GameStatePayload](t, plain[i]).Players[seat]
		if i > from && i < until && was.LastAction == "CALL" {
			marked++
			was.LastAction, was.LastAmount = "ALL-IN", 0
		}
		if got.LastAction != was.LastAction || got.LastAmount != was.LastAmount {
			t.Fatalf("frame %d shows %s %d, want %s %d", i, got.LastAction, got.LastAmount, was.LastAction, was.LastAmount)
		}
	}
	if marked == 0 {
		t.Fatal("no state shows the all-in")
	}
}

func TestReplayHandShowsAFallbackAsTheLiveTableDoes(t *testing.T) {
	cases := []struct {
		hand, n int
		status  string
	}{{31, 1, "service_error"}, {31, 8, "api_error"}, {71, 12, "illegal"}, {81, 25, "illegal"}}
	for _, c := range cases {
		r := whyRecord(t, c.hand)
		if c.status == "illegal" && r.Actions[c.n-1].Parsed.Reason == "" {
			t.Fatalf("hand %d decision %d has no reason to hide", c.hand, c.n)
		}
		frames := replayed(t, r)
		if said := readPayload[LLMActionPayload](t, frames[actedAt(t, frames, c.n)]); said.Status != c.status || said.Reason != "" || said.Action != "FOLD" {
			t.Fatalf("hand %d decision %d: %+v", c.hand, c.n, said)
		}
	}
}

func TestReplayHandFailsLoudly(t *testing.T) {
	base := whyRecord(t, 29)
	cases := map[string]func(r *history.HandRecord){
		"net":     func(r *history.HandRecord) { r.Result.Net["8"]++ },
		"applied": func(r *history.HandRecord) { r.Actions[3].Applied.Type = "CALL" },
		"seat":    func(r *history.HandRecord) { r.Actions[0].Seat++ },
		"rejected": func(r *history.HandRecord) {
			r.Actions[0].Applied = history.AppliedAction{Type: "CHECK"}
			r.Actions[0].Parsed.Action = "CHECK"
		},
		"deck":   func(r *history.HandRecord) { r.Deck[0], r.Deck[51] = r.Deck[51], r.Deck[0] },
		"button": func(r *history.HandRecord) { r.ButtonSeat = (r.ButtonSeat + 1) % 9 },
		"stack":  func(r *history.HandRecord) { r.Seats[0].StackStart += 10 },
		"blind":  func(r *history.HandRecord) { r.Blinds[1].Amount = 20 },
		"short":  func(r *history.HandRecord) { r.Actions = r.Actions[:len(r.Actions)-1] },
		"long":   func(r *history.HandRecord) { r.Actions = append(r.Actions, r.Actions[0]) },
		"board":  func(r *history.HandRecord) { r.Board = r.Board[:3] },
		"schema": func(r *history.HandRecord) { r.Schema = 4 },
		"old":    func(r *history.HandRecord) { r.Schema = 2 },
		"player": func(r *history.HandRecord) { r.Actions[1].Player = "Nobody" },
		"all-in": func(r *history.HandRecord) {
			r.Actions[15].Applied = history.AppliedAction{Type: "ALL_IN", Amount: 17772}
		},
		"unknown": func(r *history.HandRecord) { r.Actions[0].Applied = history.AppliedAction{Type: "SHOVE"} },
		"raise": func(r *history.HandRecord) {
			r.Actions[15].Applied = history.AppliedAction{Type: "RAISE", Amount: 5000}
		},
		"to call":  func(r *history.HandRecord) { r.Actions[1].ToCall = 5 },
		"pot":      func(r *history.HandRecord) { r.Actions[1].PotBefore = 5 },
		"street":   func(r *history.HandRecord) { r.Actions[1].Street = "flop" },
		"number":   func(r *history.HandRecord) { r.Actions[1].N = 7 },
		"position": func(r *history.HandRecord) { r.Seats[0].Position = "BTN" },
		"holes":    func(r *history.HandRecord) { r.Seats[0].HoleCards = []string{"As", "Ks"} },
		"stack at": func(r *history.HandRecord) { r.Actions[1].StackBefore = 5 },
	}
	for name, change := range cases {
		r := cloneRecord(t, base)
		change(&r)
		if _, err := ReplayHand(r); err == nil {
			t.Fatalf("%s: replayed without an error", name)
		} else if !strings.Contains(err.Error(), base.HandID) {
			t.Fatalf("%s: %v does not name the hand", name, err)
		}
	}
}
