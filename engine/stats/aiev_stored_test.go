package stats

import (
	"bytes"
	"encoding/json"
	"os"
	"strconv"
	"testing"

	"github.com/rizzwareengineer/no-LLMit/engine/history"
)

func allTestHands(t *testing.T) []history.HandRecord {
	t.Helper()
	var hands []history.HandRecord
	for _, p := range []string{"testdata/fixture_hands.jsonl", "../history/testdata/why_hands.jsonl"} {
		f, err := os.Open(p)
		if err != nil {
			t.Fatal(err)
		}
		h, err := history.ReadHands(f)
		f.Close()
		if err != nil {
			t.Fatal(err)
		}
		hands = append(hands, h...)
	}
	return hands
}

func statsOutput(t *testing.T, hands []history.HandRecord) []byte {
	t.Helper()
	s, tl := ComputeWithTimeline(hands)
	b, err := json.MarshalIndent(struct {
		Stats    Stats    `json:"stats"`
		Timeline Timeline `json:"timeline"`
	}{s, tl}, "", " ")
	if err != nil {
		t.Fatal(err)
	}
	return append(b, '\n')
}

func TestStatsOutputIsUnchangedByStoredAllInEV(t *testing.T) {
	bare := allTestHands(t)
	for i := range bare {
		bare[i].AIEV = nil
	}
	want := statsOutput(t, bare)

	hands := allTestHands(t)
	var buf bytes.Buffer
	for i := range hands {
		hands[i].AIEV = AIEV(hands[i])
		b, err := json.Marshal(hands[i])
		if err != nil {
			t.Fatal(err)
		}
		buf.Write(append(b, '\n'))
	}
	read, err := history.ReadHands(&buf)
	if err != nil {
		t.Fatal(err)
	}
	stored := 0
	for _, h := range read {
		if h.AIEV != nil {
			stored++
		}
	}
	if stored != 7 {
		t.Errorf("%d hands carry a stored all-in EV, want 7", stored)
	}
	if got := statsOutput(t, read); !bytes.Equal(got, want) {
		t.Errorf("stats from stored all-in EV differ from stats of hands that lack it")
	}
}

func TestAStoredAllInEVIsUsedAsItIs(t *testing.T) {
	h := fixtureHands(t)[4]
	h.AIEV = map[string]float64{"0": 40, "1": -60, "2": 20}
	seat := map[string]string{}
	for _, s := range h.Seats {
		seat[s.Name] = strconv.Itoa(s.Seat)
	}
	for _, x := range Compute([]history.HandRecord{h}).Models {
		wantFloat(t, x.Name, x.AIEVBB100, 100*h.AIEV[seat[x.Name]]/float64(h.Config.BigBlind))
	}
}

func TestAThreeWayAllInWithoutAStoredValueGivesTheSameOutputAsWithIt(t *testing.T) {
	act := func(street string, seat int, kind string, amount int) history.ActionRecord {
		return history.ActionRecord{Street: street, Seat: seat, Status: "ok", Applied: history.AppliedAction{Type: kind, Amount: amount}}
	}
	bare := history.HandRecord{
		HandID: "three-way", TableKey: "5-10-200bb", Config: history.HandConfig{SmallBlind: 5, BigBlind: 10},
		Seats:  []history.SeatRecord{{Seat: 0, Name: "A"}, {Seat: 1, Name: "B"}, {Seat: 2, Name: "C"}},
		Blinds: []history.BlindRecord{{Seat: 1, Amount: 5}, {Seat: 2, Amount: 10}},
		Board:  []string{"9h", "8h", "7c", "3h", "4s"},
		Actions: []history.ActionRecord{
			act("preflop", 0, "RAISE", 30), act("preflop", 1, "CALL", 25), act("preflop", 2, "CALL", 20),
			act("flop", 1, "ALL_IN", 270), act("flop", 2, "ALL_IN", 270), act("flop", 0, "ALL_IN", 70),
		},
		Result: history.HandResult{
			Pots:     []history.PotRecord{{Amount: 300, WinnerSeat: 0, PotNumber: 1}, {Amount: 400, WinnerSeat: 1, PotNumber: 2}},
			Showdown: []history.ShowdownRecord{{Seat: 0, HoleCards: []string{"Ah", "2h"}}, {Seat: 1, HoleCards: []string{"9c", "9d"}}, {Seat: 2, HoleCards: []string{"Tc", "Js"}}},
			Net:      map[string]int{"0": 200, "1": 100, "2": -300},
		},
	}
	stored := bare
	stored.AIEV = AIEV(bare)
	for seat, net := range bare.Result.Net {
		if near(stored.AIEV[seat], float64(net)) {
			t.Fatalf("seat %s has an all-in EV equal to its net result %d, so the hand proves nothing", seat, net)
		}
	}
	got, want := statsOutput(t, []history.HandRecord{bare}), statsOutput(t, []history.HandRecord{stored})
	if !bytes.Equal(got, want) {
		t.Errorf("without the stored value\n%s\nwith it\n%s", got, want)
	}
}
