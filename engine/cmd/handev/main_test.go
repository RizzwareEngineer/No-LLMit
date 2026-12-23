package main

import (
	"bytes"
	"encoding/json"
	"io"
	"math"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"testing"

	"github.com/rizzwareengineer/no-LLMit/engine/game"
	"github.com/rizzwareengineer/no-LLMit/engine/history"
	"github.com/rizzwareengineer/no-LLMit/engine/stats"
)

func loadFixtures(t *testing.T) []history.HandRecord {
	t.Helper()
	mock, err := os.Open("../../../dataset/tests/fixtures/mock/hands.jsonl")
	if err != nil {
		t.Fatal(err)
	}
	defer mock.Close()
	files, err := filepath.Glob("../../api/testdata/records/*.json")
	if err != nil || len(files) == 0 {
		t.Fatalf("%d saved records, %v", len(files), err)
	}
	var scripted bytes.Buffer
	for _, file := range files {
		b, err := os.ReadFile(file)
		if err != nil {
			t.Fatal(err)
		}
		var saved struct {
			Hand json.RawMessage `json:"p_hand"`
		}
		if err := json.Unmarshal(b, &saved); err != nil {
			t.Fatal(err)
		}
		if err := json.Compact(&scripted, saved.Hand); err != nil {
			t.Fatal(err)
		}
		scripted.WriteByte('\n')
	}
	hands, err := readHands(io.MultiReader(&scripted, mock))
	if err != nil {
		t.Fatal(err)
	}
	return hands
}

func TestPerSeatValuesAgreeWithEngineStatsAndTheRecords(t *testing.T) {
	hands := loadFixtures(t)
	values, err := seatValues(hands)
	if err != nil {
		t.Fatal(err)
	}
	byHand, name, shown := map[string]history.HandRecord{}, map[string]map[int]string{}, map[string]map[int]bool{}
	seats := 0
	for _, h := range hands {
		byHand[h.HandID] = h
		name[h.HandID], shown[h.HandID] = map[int]string{}, map[int]bool{}
		for _, s := range h.Seats {
			name[h.HandID][s.Seat] = s.Name
			seats++
		}
		for _, sd := range h.Result.Showdown {
			shown[h.HandID][sd.Seat] = true
		}
	}
	if len(values) != seats {
		t.Fatalf("%d values for %d seats", len(values), seats)
	}
	sum, n, named := map[string]float64{}, map[string]int{}, 0
	for _, v := range values {
		sum[name[v.HandID][v.Seat]] += v.AllInEVNetBB
		n[name[v.HandID][v.Seat]]++
		h := byHand[v.HandID]
		if last := h.Actions[len(h.Actions)-1].Street; len(h.Result.Showdown) < 2 || last == "river" {
			net := float64(h.Result.Net[strconv.Itoa(v.Seat)]) / float64(h.Config.BigBlind)
			if math.Abs(v.AllInEVNetBB-net) > 1e-12 {
				t.Errorf("%s seat %d: no all-in before the river, yet %v against a net of %v", v.HandID, v.Seat, v.AllInEVNetBB, net)
			}
		}
		if (v.ShowdownHand != nil) != shown[v.HandID][v.Seat] {
			t.Errorf("%s seat %d: showdown hand %v", v.HandID, v.Seat, v.ShowdownHand)
		}
		if v.ShowdownHand != nil {
			named++
		}
	}
	if named == 0 {
		t.Error("no showdown in the fixtures")
	}
	s := stats.Compute(hands)
	if len(s.Models) != len(sum) {
		t.Fatalf("%d models, %d names", len(s.Models), len(sum))
	}
	adjusted := 0
	for _, m := range s.Models {
		if n[m.Name] != m.Hands {
			t.Errorf("%s: %d hands here, %d in engine/stats", m.Name, n[m.Name], m.Hands)
		}
		if got, want := 100*sum[m.Name]/float64(n[m.Name]), m.AIEVBB100; math.Abs(got-want) > 1e-9 {
			t.Errorf("%s: all-in EV BB/100 %.12f from the per-seat values, %.12f from engine/stats", m.Name, got, want)
		}
		if math.Abs(m.AIEVBB100-m.BB100) > 1e-6 {
			adjusted++
		}
	}
	if adjusted == 0 {
		t.Error("no player's all-in EV differs from its net; the fixtures prove nothing")
	}
}

func evaluate(t *testing.T, cs string) game.HandResult {
	t.Helper()
	parsed, err := cards(strings.Fields(cs))
	if err != nil {
		t.Fatal(err)
	}
	return game.EvaluateHand(parsed)
}

func TestHandNames(t *testing.T) {
	for cs, want := range map[string]string{
		"Ah 9d As 9c 2h 3d 7s": "two pair, aces and nines",
		"Ah Kd 9s 7c 4h 3d 2s": "high card, ace",
		"9h 9d As Kc 2h 3d 7s": "one pair, nines",
		"7h 7d 7s Kc 2h 3d 9s": "three of a kind, sevens",
		"Ah 2d 3s 4c 5h Kd Ks": "straight, five high",
		"Th Jd Qs Kc Ah 2d 2s": "straight, ace high",
		"Ah 9h 4h 3h 2h Kd Ks": "flush, ace high",
		"Kh Kd Ks 5c 5h 2d 3s": "full house, kings full of fives",
		"Qh Qd Qs Qc 5h 2d 3s": "four of a kind, queens",
		"5h 6h 7h 8h 9h 2d 3s": "straight flush, nine high",
		"Th Jh Qh Kh Ah 2d 3s": "royal flush",
	} {
		if got := HandName(evaluate(t, cs)); got != want {
			t.Errorf("%s: %q, want %q", cs, got, want)
		}
	}
}

func TestAHandIDSeenTwiceIsAnError(t *testing.T) {
	line := `{"schema":2,"hand_id":"h1","table_id":"t","config":{"big_blind":10}}`
	if _, err := readHands(strings.NewReader(line + "\n" + line + "\n")); err == nil || !strings.Contains(err.Error(), "appears twice") {
		t.Errorf("err %v", err)
	}
	if _, err := readHands(strings.NewReader("{not json}\n")); err == nil {
		t.Error("an unreadable line should be an error, not skipped")
	}
}
