package api

import (
	"bytes"
	"encoding/json"
	"flag"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/rizzwareengineer/no-LLMit/engine/game"
)

var updateSaved = flag.Bool("update", false, "rewrite the saved requests, hand records and web contract from the engine's code instead of comparing with them")

func matchesSaved(t *testing.T, path string, v any) {
	t.Helper()
	built, err := json.MarshalIndent(v, "", "  ")
	if err != nil {
		t.Fatal(err)
	}
	built = append(built, '\n')
	if *updateSaved {
		if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(path, built, 0o644); err != nil {
			t.Fatal(err)
		}
		return
	}
	saved, err := os.ReadFile(path)
	if err != nil {
		t.Fatalf("%v: run go test ./api -run '%s' -update from engine/ to save it", err, t.Name())
	}
	if !bytes.Equal(saved, built) {
		t.Errorf("%s differs from what the engine builds now (- saved, + built):\n%s\nif the change is meant, run go test ./api -run '%s' -update from engine/ and commit the files it rewrites", path, lineDiff(saved, built), t.Name())
	}
}

func lineDiff(saved, built []byte) string {
	a, b := strings.Split(string(saved), "\n"), strings.Split(string(built), "\n")
	common := make([][]int, len(a)+1)
	for i := range common {
		common[i] = make([]int, len(b)+1)
	}
	for i := len(a) - 1; i >= 0; i-- {
		for j := len(b) - 1; j >= 0; j-- {
			if a[i] == b[j] {
				common[i][j] = common[i+1][j+1] + 1
			} else {
				common[i][j] = max(common[i+1][j], common[i][j+1])
			}
		}
	}
	var out []string
	for i, j := 0, 0; i < len(a) || j < len(b); {
		switch {
		case i < len(a) && j < len(b) && a[i] == b[j]:
			i, j = i+1, j+1
		case i < len(a) && (j == len(b) || common[i+1][j] >= common[i][j+1]):
			out = append(out, fmt.Sprintf("-%4d %s", i+1, a[i]))
			i++
		default:
			out = append(out, fmt.Sprintf("+%4d %s", j+1, b[j]))
			j++
		}
	}
	return strings.Join(out, "\n")
}

func seededDeal(t *testing.T, seed int64, button int, stacks ...int) *game.GameState {
	t.Helper()
	return seededDealAt(t, game.Stakes{SmallBlind: 5, BigBlind: 10}, seed, button, stacks...)
}

func seededDealAt(t *testing.T, stakes game.Stakes, seed int64, button int, stacks ...int) *game.GameState {
	t.Helper()
	names := []string{"A", "B", "C", "D", "E", "F", "G", "H", "I"}[:len(stacks)]
	gs := game.NewGame(game.GameConfig{PlayerNames: names, StartingStack: 1000, Stakes: stakes, Seed: seed})
	for i, s := range stacks {
		gs.Players[i].Stack = s
	}
	gs.ButtonIdx = button
	if err := gs.StartHand(); err != nil {
		t.Fatal(err)
	}
	return gs
}

func playOn(t *testing.T, gs *game.GameState, steps ...func(*game.GameState)) *game.GameState {
	t.Helper()
	for _, step := range steps {
		step(gs)
	}
	return gs
}

const savedRequests = "testdata/requests"

func TestTheRequestsTheEngineSendsTheModelServiceAreTheSavedOnes(t *testing.T) {
	fold, call, check, allIn := game.ActionFold, game.ActionCall, game.ActionCheck, game.ActionAllIn
	raise := game.ActionRaise
	sixHandedToTheFlop := func(t *testing.T) *game.GameState {
		return playOn(t, seededDeal(t, 606, 2, 1000, 1200, 800, 1000, 950, 1100),
			act(t, fold, 0), act(t, raise, 30), act(t, fold, 0), act(t, call, 0), act(t, fold, 0), act(t, call, 0))
	}
	states := []struct {
		name  string
		state func(t *testing.T) *game.GameState
	}{
		{"nine_seats_preflop_the_cutoff_faces_a_raise_and_a_call", func(t *testing.T) *game.GameState {
			return playOn(t, seededDeal(t, 909, 6, 2057, 2000, 2000, 2000, 2000, 1990, 1995, 1953, 1990),
				act(t, fold, 0), act(t, raise, 30), act(t, call, 0), act(t, fold, 0), act(t, fold, 0))
		}},
		{"heads_up_preflop_the_button_faces_a_three_bet", func(t *testing.T) *game.GameState {
			return playOn(t, seededDeal(t, 202, 0, 1500, 900), act(t, raise, 30), act(t, raise, 90))
		}},
		{"flop_the_first_to_act_after_a_three_way_call", func(t *testing.T) *game.GameState {
			return sixHandedToTheFlop(t)
		}},
		{"turn_facing_a_bet_after_a_flop_check_raise", func(t *testing.T) *game.GameState {
			return playOn(t, sixHandedToTheFlop(t),
				act(t, check, 0), act(t, raise, 40), act(t, fold, 0), act(t, raise, 120), act(t, call, 0),
				act(t, raise, 150))
		}},
		{"river_checked_to_the_last_player", func(t *testing.T) *game.GameState {
			return playOn(t, sixHandedToTheFlop(t),
				act(t, check, 0), act(t, check, 0), act(t, raise, 40), act(t, call, 0), act(t, fold, 0),
				act(t, check, 0), act(t, check, 0),
				act(t, check, 0))
		}},
		{"flop_bet_into_a_side_pot_behind_a_short_all_in", func(t *testing.T) *game.GameState {
			return playOn(t, seededDeal(t, 404, 0, 1000, 1000, 1000, 120),
				act(t, allIn, 0), act(t, call, 0), act(t, call, 0), act(t, call, 0),
				act(t, check, 0), act(t, raise, 100))
		}},
		{"facing_an_all_in_that_covers_the_stack", func(t *testing.T) *game.GameState {
			return playOn(t, seededDeal(t, 505, 0, 1000, 1000, 250), act(t, allIn, 0), act(t, fold, 0))
		}},
		{"facing_an_all_in_raise_with_chips_behind", func(t *testing.T) *game.GameState {
			return playOn(t, seededDeal(t, 707, 0, 400, 1000, 1000), act(t, allIn, 0))
		}},
		{"preflop_the_big_blind_may_check_or_raise_after_two_calls", func(t *testing.T) *game.GameState {
			return playOn(t, seededDeal(t, 121, 0, 12000, 1000, 1000), act(t, call, 0), act(t, call, 0))
		}},
		{"flop_facing_a_bet_with_too_few_chips_for_a_full_raise", func(t *testing.T) *game.GameState {
			return playOn(t, seededDeal(t, 808, 0, 1000, 180, 135),
				act(t, raise, 30), act(t, call, 0), act(t, call, 0),
				act(t, check, 0), act(t, raise, 100), act(t, fold, 0))
		}},
		{"flop_an_opening_all_in_is_raised_to_exactly_the_stack_of_the_third_player", func(t *testing.T) *game.GameState {
			return playOn(t, seededDealAt(t, game.Stakes{SmallBlind: 100, BigBlind: 200}, 303, 0, 10200, 4200, 29750),
				act(t, raise, 1200), act(t, call, 0), act(t, call, 0),
				act(t, allIn, 0), act(t, raise, 9000))
		}},
		{"flop_the_bettor_faces_a_raise_of_thousands_of_chips", func(t *testing.T) *game.GameState {
			return playOn(t, seededDealAt(t, game.Stakes{SmallBlind: 100, BigBlind: 200}, 111, 0, 40000, 38750, 41330),
				act(t, raise, 600), act(t, call, 0), act(t, call, 0),
				act(t, raise, 1200), act(t, raise, 3600), act(t, fold, 0))
		}},
	}
	for _, s := range states {
		t.Run(s.name, func(t *testing.T) {
			gs := s.state(t)
			if !gs.IsWaitingForAction() {
				t.Fatalf("nobody is to act on %s", gs.Street)
			}
			matchesSaved(t, filepath.Join(savedRequests, s.name+".json"), buildDecisionRequest(gs, buildLLMValidActions(gs)))
		})
	}
}
