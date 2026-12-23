package api

import (
	"encoding/json"
	"maps"
	"math"
	"os"
	"path/filepath"
	"reflect"
	"slices"
	"strings"
	"testing"

	"github.com/rizzwareengineer/no-LLMit/engine/game"
	"github.com/rizzwareengineer/no-LLMit/engine/history"
	"github.com/rizzwareengineer/no-LLMit/engine/stats"
	"github.com/rizzwareengineer/no-LLMit/engine/store"
)

func blindsAllInHand(t *testing.T) history.HandRecord {
	t.Helper()
	gs := game.NewGame(game.GameConfig{PlayerNames: []string{"A", "B"}, StartingStack: 1000, Stakes: game.Stakes{SmallBlind: 5, BigBlind: 10}, Seed: 1})
	gs.Players[0].Stack, gs.Players[1].Stack = 3, 7
	if err := gs.StartHand(); err != nil {
		t.Fatal(err)
	}
	rec := newHandRecorder(gs, "tbl_blinds", "", 0, "", nil)
	for !gs.IsHandComplete() {
		gs.AdvanceStreet()
	}
	h, _ := rec.finish(gs)
	if len(h.Actions) != 0 || len(h.Board) != 5 {
		t.Fatalf("%d decisions on board %v, want none on a full board", len(h.Actions), h.Board)
	}
	return h
}

func turnAllInHand(t *testing.T) history.HandRecord {
	t.Helper()
	h, _ := playTable(t, abc, nil, [][]string{{"As", "Ah"}, {"Ks", "Kh"}, {"4h", "5h"}}, []string{"Qc", "7d", "2c", "9s", "3d"},
		replies{reply("RAISE", 30), reply("CALL", 0), reply("FOLD", 0), reply("CHECK", 0), reply("CHECK", 0), reply("ALL_IN", 0), reply("CALL", 0)})
	return h
}

func preflopAllInHand(t *testing.T) history.HandRecord {
	t.Helper()
	h, _ := playTable(t, abc, nil, [][]string{{"As", "Ah"}, {"Ks", "Kh"}, {"4h", "5h"}}, []string{"Kd", "7d", "2c", "9s", "Qd"},
		replies{reply("ALL_IN", 0), reply("CALL", 0), reply("FOLD", 0)})
	return h
}

func TestAFinishedHandCarriesTheAllInEVOfEverySeat(t *testing.T) {
	hands := statsHands(t)
	for _, c := range []struct {
		name     string
		hand     history.HandRecord
		adjusted bool
	}{
		{"won by folds", hands[0], false},
		{"went to the river", hands[1], false},
		{"all-in on the flop", hands[3], true},
		{"all-in on the turn", turnAllInHand(t), true},
		{"all-in before the flop", preflopAllInHand(t), true},
		{"all-in from the blinds without a decision", blindsAllInHand(t), false},
	} {
		t.Run(c.name, func(t *testing.T) {
			sum, differs := 0.0, false
			for _, s := range c.hand.Seats {
				ev, ok := c.hand.AIEV[s.Seat]
				if !ok {
					t.Errorf("seat %d has no all-in EV in %v", s.Seat, c.hand.AIEV)
				}
				sum += ev
				differs = differs || ev != float64(c.hand.Result.Net[s.Seat])
			}
			if len(c.hand.AIEV) != len(c.hand.Seats) || math.Abs(sum) > 1e-6 {
				t.Errorf("all-in EV %v for %d seats adds up to %v", c.hand.AIEV, len(c.hand.Seats), sum)
			}
			if differs != c.adjusted {
				t.Errorf("all-in EV %v against the net %v: differs %v, want %v", c.hand.AIEV, c.hand.Result.Net, differs, c.adjusted)
			}
		})
	}
	if first, second := preflopAllInHand(t).AIEV, preflopAllInHand(t).AIEV; !maps.Equal(first, second) {
		t.Errorf("sampled boards gave %v, then %v", first, second)
	}
}

func TestEveryShownHandCarriesItsName(t *testing.T) {
	hands := statsHands(t)
	names := func(h history.HandRecord) map[int]string {
		out := map[int]string{}
		for _, sd := range h.Result.Showdown {
			out[sd.Seat] = sd.Hand
		}
		return out
	}
	for _, c := range []struct {
		name string
		hand history.HandRecord
		want map[int]string
	}{
		{"won by folds", hands[0], map[int]string{}},
		{"went to the river", hands[1], map[int]string{0: "Pair of Aces", 1: "K high"}},
		{"all-in on the flop", hands[3], map[int]string{0: "Flush, A high", 2: "Straight, J high"}},
		{"all-in before the flop", preflopAllInHand(t), map[int]string{0: "Pair of Aces", 1: "Three of a Kind, Kings"}},
	} {
		t.Run(c.name, func(t *testing.T) {
			if got := names(c.hand); !maps.Equal(got, c.want) {
				t.Errorf("shown hands %v, want %v", got, c.want)
			}
		})
	}
	t.Run("all-in from the blinds without a decision", func(t *testing.T) {
		h := blindsAllInHand(t)
		if len(h.Result.Showdown) != 2 {
			t.Fatalf("%d hands shown, want 2", len(h.Result.Showdown))
		}
		for _, sd := range h.Result.Showdown {
			want := game.DescribeHand(game.EvaluateHand(mustCards(t, slices.Concat(sd.HoleCards, h.Board))))
			if sd.Hand != want {
				t.Errorf("seat %d is named %q, its seven cards make %q", sd.Seat, sd.Hand, want)
			}
		}
	})
}

func writeHands(t *testing.T, dir string, hands []history.HandRecord) {
	t.Helper()
	var b strings.Builder
	for _, h := range hands {
		line, err := json.Marshal(h)
		if err != nil {
			t.Fatal(err)
		}
		b.Write(append(line, '\n'))
	}
	if err := os.WriteFile(filepath.Join(dir, "hands.jsonl"), []byte(b.String()), 0o644); err != nil {
		t.Fatal(err)
	}
}

func TestASavedHandWithoutAnAllInEVIsLeftOutOfTheStats(t *testing.T) {
	hands := statsHands(t)
	want := statsOf(projectAll(hands[:4]))
	hands[4].AIEV = nil
	dir := t.TempDir()
	writeHands(t, dir, hands)
	c := newStatsCache(newHub(), store.Open(store.Config{Dir: dir}).Loader, nil)
	go c.run(t.Context(), nil)
	waitFor(t, "the load", func() bool { raw, _ := fullStats(t, c); return raw != nil })
	_, got := fullStats(t, c)
	if got.Scope.Hands != 4 || !reflect.DeepEqual(modelNets(got), modelNets(want)) {
		t.Errorf("%d hands with nets %v, want 4 with %v", got.Scope.Hands, modelNets(got), modelNets(want))
	}
}

func modelNets(s stats.Stats) map[string]int {
	out := map[string]int{}
	for _, m := range s.Models {
		out[m.Name] = m.NetChips
	}
	return out
}
