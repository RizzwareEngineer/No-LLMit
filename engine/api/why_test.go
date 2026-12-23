package api

import (
	"encoding/json"
	"fmt"
	"os"
	"reflect"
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

func replayed(t *testing.T, r history.HandRecord) []TablePayload {
	t.Helper()
	rows, err := ReplayHand(r)
	if err != nil {
		t.Fatal(err)
	}
	return rows
}

func movedAt(t *testing.T, rows []TablePayload, n int) int {
	t.Helper()
	i := slices.IndexFunc(rows, func(r TablePayload) bool { return r.Turn != nil && r.Turn.Move != nil && r.Turn.Turn == n })
	if i < 0 {
		t.Fatalf("no row for decision %d", n)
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
		rows := replayed(t, r)
		last := rows[len(rows)-1].State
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

func TestReplayHandGoesThroughTheRowsOfTheLiveTableInOrder(t *testing.T) {
	for _, r := range whyRecords(t) {
		rows := replayed(t, r)
		if first := rows[0]; first.Turn != nil || first.State.HandNumber != r.HandNumber || first.State.Street != "preflop" || first.StartingStack != r.Config.StartingStack {
			t.Fatalf("starts with %+v", first)
		}
		n := 0
		for i, row := range rows {
			if row.Turn == nil || row.Turn.Move == nil || row.Turn.Applied {
				continue
			}
			a, turn, said := r.Actions[n], *row.Turn, row.Turn.Move
			n++
			asked, played := rows[i-1], rows[i+1]
			if asked.Turn == nil || asked.Turn.Move != nil || asked.Turn.Turn != n || asked.Turn.PlayerIdx != a.Seat || asked.State.Street != a.Street {
				t.Fatalf("hand %d decision %d comes after %+v", r.HandNumber, n, asked.Turn)
			}
			if !played.Turn.Applied || played.Turn.Turn != n || !reflect.DeepEqual(asked.State, row.State) || reflect.DeepEqual(played.State, row.State) {
				t.Fatalf("hand %d decision %d is followed by %+v; want the state to change only when the move is played", r.HandNumber, n, played.Turn)
			}
			if turn.Turn != n || turn.PlayerIdx != a.Seat || turn.PlayerName != a.Player || said.Status != a.Status {
				t.Fatalf("hand %d decision %d: %+v", r.HandNumber, n, turn)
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
	rows := replayed(t, r)
	i := movedAt(t, rows, 16)
	if said := rows[i].Turn.Move; said.Action != "ALL_IN" || said.Amount != 0 || said.Reason != a.Parsed.Reason {
		t.Fatalf("the move says %+v", said)
	}
	for _, row := range rows[i+1:] {
		if p := row.State.Players[a.Seat]; p.LastAction != "ALL-IN" || p.LastAmount != 0 || p.Status != "active" {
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
	rows := replayed(t, r)
	from := movedAt(t, rows, n)
	next := slices.IndexFunc(r.Actions[n:], func(a history.ActionRecord) bool { return a.Seat == seat })
	if next < 0 {
		t.Fatal("the seat does not act again, so the hand proves nothing")
	}
	until := movedAt(t, rows, r.Actions[n+next].N)
	marked := 0
	for i, row := range rows {
		got, was := row.State.Players[seat], plain[i].State.Players[seat]
		if i > from && i <= until && was.LastAction == "CALL" {
			marked++
			was.LastAction, was.LastAmount = "ALL-IN", 0
		}
		if got.LastAction != was.LastAction || got.LastAmount != was.LastAmount {
			t.Fatalf("row %d shows %s %d, want %s %d", i, got.LastAction, got.LastAmount, was.LastAction, was.LastAmount)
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
		rows := replayed(t, r)
		if said := rows[movedAt(t, rows, c.n)].Turn.Move; said.Status != c.status || said.Reason != "" || said.Action != "FOLD" {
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
