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
	if len(hands) != 11 {
		t.Fatalf("%d records, want 11", len(hands))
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

func TestReplayHandReplaysEveryRecordToItsNet(t *testing.T) {
	runOuts := []int{}
	for _, r := range whyRecords(t) {
		h, err := ReplayHand(r, 0)
		if r.HandNumber == 4 {
			if err == nil || !strings.Contains(err.Error(), "the net per seat is map[2:-130 3:1220 4:-1330 7:-5 8:245], the record says map[2:-130 3:-80 4:-1330 7:-5 8:1545]") {
				t.Fatalf("hand 4 pays its side pot to the short all-in in the record; got %v", err)
			}
			continue
		}
		if err != nil {
			t.Fatal(err)
		}
		if h.RunOut {
			runOuts = append(runOuts, r.HandNumber)
		}
		if len(h.Decisions) != len(r.Actions) {
			t.Fatalf("hand %d: %d decisions, record has %d", r.HandNumber, len(h.Decisions), len(r.Actions))
		}
		var last GameStatePayload
		for i := len(h.Frames) - 1; i >= 0; i-- {
			var f struct {
				Type    MessageType      `json:"type"`
				Payload GameStatePayload `json:"payload"`
			}
			if err := json.Unmarshal(h.Frames[i], &f); err != nil {
				t.Fatal(err)
			}
			if f.Type == MsgGameState {
				last = f.Payload
				break
			}
		}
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
	if !slices.Equal(runOuts, []int{29, 71, 91}) {
		t.Fatalf("run-outs with a burn before each flop card: %v", runOuts)
	}
}

func TestReplayHandSendsTheLiveMessagesInOrder(t *testing.T) {
	r := whyRecords(t)[1]
	h, err := ReplayHand(r, 16)
	if err != nil {
		t.Fatal(err)
	}
	type frame struct {
		Seq     int             `json:"seq"`
		Table   string          `json:"table"`
		Type    MessageType     `json:"type"`
		Payload json.RawMessage `json:"payload"`
	}
	var fs []frame
	for i, raw := range h.Frames {
		var f frame
		if err := json.Unmarshal(raw, &f); err != nil {
			t.Fatal(err)
		}
		if f.Seq != i+1 || f.Table != "why-29" {
			t.Fatalf("frame %d: seq %d table %q", i, f.Seq, f.Table)
		}
		fs = append(fs, f)
	}
	if fs[0].Type != MsgHandStart || fs[1].Type != MsgGameState {
		t.Fatalf("starts %s %s", fs[0].Type, fs[1].Type)
	}
	featured := 0
	for _, d := range h.Decisions {
		if fs[d.Thinking].Type != MsgLLMThinking || fs[d.Acted].Type != MsgLLMAction || fs[d.Applied].Type != MsgGameState {
			t.Fatalf("decision %d points at %s %s %s", d.N, fs[d.Thinking].Type, fs[d.Acted].Type, fs[d.Applied].Type)
		}
		if d.Thinking+1 != d.Acted || d.Acted+1 != d.Applied {
			t.Fatalf("decision %d frames %d %d %d", d.N, d.Thinking, d.Acted, d.Applied)
		}
		var act LLMActionPayload
		if err := json.Unmarshal(fs[d.Acted].Payload, &act); err != nil {
			t.Fatal(err)
		}
		if act.Reason != d.Reason || act.PlayerIdx != d.Seat {
			t.Fatalf("decision %d: payload %+v vs %+v", d.N, act, d)
		}
		if shown := map[bool]string{false: d.Action, true: d.Recorded.Type}[d.AsCall]; act.Action != shown {
			t.Fatalf("decision %d shows %s, want %s", d.N, act.Action, shown)
		}
		if d.AsCall && act.Amount != 0 {
			t.Fatalf("decision %d shows an all-in with %d chips", d.N, act.Amount)
		}
		if d.Featured {
			featured++
			a := r.Actions[d.N-1]
			if d.N != 16 || d.Reason != a.Parsed.Reason || d.Recorded != a.Applied || !d.AsCall || d.Action != "CALL" || d.StackBefore != a.StackBefore || d.ToCall != a.ToCall {
				t.Fatalf("featured %+v", d)
			}
		}
		if d.Fallback && d.Reason != "" {
			t.Fatalf("decision %d is a fallback with a reason", d.N)
		}
		if !d.Featured && d.AsCall {
			t.Fatalf("decision %d is counted as a call", d.N)
		}
	}
	if featured != 1 {
		t.Fatalf("%d featured decisions", featured)
	}
}

func TestReplayHandShowsAFallbackAsTheLiveTableDoes(t *testing.T) {
	rs := whyRecords(t)
	cases := []struct {
		hand, n int
		status  string
	}{{63, 14, "service_error"}, {31, 1, "service_error"}, {31, 8, "api_error"}, {69, 21, "illegal"}}
	for _, c := range cases {
		i := slices.IndexFunc(rs, func(r history.HandRecord) bool { return r.HandNumber == c.hand })
		h, err := ReplayHand(rs[i], 0)
		if err != nil {
			t.Fatal(err)
		}
		d := h.Decisions[c.n-1]
		if d.Status != c.status || !d.Fallback || d.Reason != "" || d.Action != "FOLD" || rs[i].Actions[c.n-1].Parsed.Reason == "" {
			t.Fatalf("hand %d decision %d: %+v", c.hand, c.n, d)
		}
	}
}

func TestWhyDeckMovesOnlyARunOutBoard(t *testing.T) {
	rs := whyRecords(t)
	for _, r := range rs {
		deck, moved, err := whyDeck(r)
		if err != nil {
			t.Fatal(err)
		}
		if !moved {
			if !slices.Equal(deck, r.Deck) {
				t.Fatalf("hand %d: deck changed", r.HandNumber)
			}
			continue
		}
		if !slices.Equal(deck[:18], r.Deck[:18]) || !slices.Equal([]string{deck[19], deck[20], deck[21], deck[23], deck[25]}, r.Board) {
			t.Fatalf("hand %d: holes or board moved wrongly", r.HandNumber)
		}
		a, b := slices.Clone(deck), slices.Clone(r.Deck)
		slices.Sort(a)
		slices.Sort(b)
		if !slices.Equal(a, b) {
			t.Fatalf("hand %d: not the same 52 cards", r.HandNumber)
		}
	}
	r := cloneRecord(t, rs[1])
	r.Board = []string{r.Deck[30], r.Deck[31], r.Deck[32], r.Deck[33], r.Deck[34]}
	if _, _, err := whyDeck(r); err == nil {
		t.Fatal("accepted a board the deck does not deal")
	}
	r.Board = append(r.Board, r.Deck[35])
	if _, _, err := whyDeck(r); err == nil {
		t.Fatal("accepted six board cards")
	}
}

func TestReplayHandFailsLoudly(t *testing.T) {
	base := whyRecords(t)[1]
	cases := map[string]func(r *history.HandRecord){
		"net":     func(r *history.HandRecord) { r.Result.Net["8"]++ },
		"applied": func(r *history.HandRecord) { r.Actions[3].Applied.Type = "CALL" },
		"seat":    func(r *history.HandRecord) { r.Actions[0].Seat++ },
		"rejected": func(r *history.HandRecord) {
			r.Actions[0].Applied = history.AppliedAction{Type: "CHECK"}
			r.Actions[0].Parsed.Action = "CHECK"
		},
		"deck":      func(r *history.HandRecord) { r.Deck[0], r.Deck[51] = r.Deck[51], r.Deck[0] },
		"button":    func(r *history.HandRecord) { r.ButtonSeat = (r.ButtonSeat + 1) % 9 },
		"stack":     func(r *history.HandRecord) { r.Seats[0].StackStart += 10 },
		"blind":     func(r *history.HandRecord) { r.Blinds[1].Amount = 20 },
		"short":     func(r *history.HandRecord) { r.Actions = r.Actions[:len(r.Actions)-1] },
		"long":      func(r *history.HandRecord) { r.Actions = append(r.Actions, r.Actions[0]) },
		"board":     func(r *history.HandRecord) { r.Board = r.Board[:3] },
		"schema":    func(r *history.HandRecord) { r.Schema = 3 },
		"no such n": func(r *history.HandRecord) {},
		"unknown":   func(r *history.HandRecord) { r.Actions[0].Applied = history.AppliedAction{Type: "SHOVE"} },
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
		featured := 16
		if name == "no such n" {
			featured = 99
		}
		if _, err := ReplayHand(r, featured); err == nil {
			t.Fatalf("%s: replayed without an error", name)
		} else if !strings.Contains(err.Error(), base.HandID) {
			t.Fatalf("%s: %v does not name the hand", name, err)
		}
	}
}
