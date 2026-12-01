package api

import (
	"reflect"
	"testing"

	"github.com/rizzwareengineer/no-LLMit/engine/game"
)

func dealtWithStacks(t *testing.T, stacks ...int) *game.GameState {
	t.Helper()
	t.Setenv("FIXTURE_SEED", "20261129")
	names := []string{"A", "B", "C", "D", "E", "F"}[:len(stacks)]
	gs := game.NewGame(game.GameConfig{PlayerNames: names, StartingStack: 1000, Stakes: game.Stakes{SmallBlind: 5, BigBlind: 10}})
	for i, s := range stacks {
		gs.Players[i].Stack = s
	}
	gs.ButtonIdx = 0
	if err := gs.StartHand(); err != nil {
		t.Fatal(err)
	}
	return gs
}

func TestTheModelsLegalMoves(t *testing.T) {
	type step struct {
		typ    game.ActionType
		amount int
	}
	cases := []struct {
		name   string
		stacks []int
		steps  []step
		want   []game.LLMValidAction
	}{
		{"a call below the stack is listed as CALL with the chips to add",
			[]int{1000, 1000, 1000}, nil,
			[]game.LLMValidAction{{Type: "FOLD"}, {Type: "CALL", Amount: 10}, {Type: "RAISE", Min: 20, Max: 1000}, {Type: "ALL-IN", Amount: 1000}}},
		{"preflop a sized move is listed as RAISE because the blinds are the bet",
			[]int{1000, 1000, 1000}, []step{{game.ActionCall, 0}, {game.ActionCall, 0}},
			[]game.LLMValidAction{{Type: "FOLD"}, {Type: "CHECK"}, {Type: "RAISE", Min: 20, Max: 1000}, {Type: "ALL-IN", Amount: 1000}}},
		{"a call that equals the stack is listed as CALL for the whole stack and as ALL-IN",
			[]int{1000, 200, 1000}, []step{{game.ActionRaise, 200}},
			[]game.LLMValidAction{{Type: "FOLD"}, {Type: "CALL", Amount: 195}, {Type: "ALL-IN", Amount: 200}}},
		{"a call that exceeds the stack is listed as CALL for the whole stack and as ALL-IN",
			[]int{1000, 100, 1000}, []step{{game.ActionRaise, 200}},
			[]game.LLMValidAction{{Type: "FOLD"}, {Type: "CALL", Amount: 95}, {Type: "ALL-IN", Amount: 100}}},
		{"a stack one chip over the call is listed CALL and ALL-IN but no raise",
			[]int{1000, 201, 1000}, []step{{game.ActionRaise, 200}},
			[]game.LLMValidAction{{Type: "FOLD"}, {Type: "CALL", Amount: 195}, {Type: "ALL-IN", Amount: 201}}},
		{"a player who acted and faces a short all-in is listed only FOLD and CALL",
			[]int{1000, 1000, 150}, []step{{game.ActionRaise, 100}, {game.ActionCall, 0}, {game.ActionAllIn, 0}},
			[]game.LLMValidAction{{Type: "FOLD"}, {Type: "CALL", Amount: 50}}},
		{"facing a lone all-in the player is listed FOLD and CALL",
			[]int{1000, 1000, 300}, []step{{game.ActionRaise, 100}, {game.ActionFold, 0}, {game.ActionAllIn, 0}},
			[]game.LLMValidAction{{Type: "FOLD"}, {Type: "CALL", Amount: 200}}},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			gs := dealtWithStacks(t, c.stacks...)
			for _, s := range c.steps {
				if err := gs.ProcessAction(game.Action{Type: s.typ, Amount: s.amount, PlayerIdx: gs.CurrentPlayerIdx}); err != nil {
					t.Fatal(err)
				}
			}
			if got := buildLLMValidActions(gs); !reflect.DeepEqual(got, c.want) {
				t.Errorf("listed\n %+v\nwant\n %+v", got, c.want)
			}
		})
	}
	t.Run("an opening sized move is listed as BET with its street-total range", func(t *testing.T) {
		gs := threeHanded(t, act(t, game.ActionCall, 0), act(t, game.ActionCall, 0), act(t, game.ActionCheck, 0))
		want := []game.LLMValidAction{{Type: "FOLD"}, {Type: "CHECK"}, {Type: "BET", Min: 10, Max: 1990}, {Type: "ALL-IN", Amount: 1990}}
		if got := buildLLMValidActions(gs); !reflect.DeepEqual(got, want) {
			t.Errorf("listed %+v, want %+v", got, want)
		}
	})
	t.Run("a sized move facing a bet is listed as RAISE with its street-total range", func(t *testing.T) {
		gs := threeHanded(t, act(t, game.ActionCall, 0), act(t, game.ActionCall, 0), act(t, game.ActionCheck, 0), act(t, game.ActionRaise, 30))
		want := []game.LLMValidAction{{Type: "FOLD"}, {Type: "CALL", Amount: 30}, {Type: "RAISE", Min: 60, Max: 1990}, {Type: "ALL-IN", Amount: 1990}}
		if got := buildLLMValidActions(gs); !reflect.DeepEqual(got, want) {
			t.Errorf("listed %+v, want %+v", got, want)
		}
	})
	t.Run("the CALL listed for a covered stack and the listed ALL-IN play the same move", func(t *testing.T) {
		gs := dealtWithStacks(t, 1000, 200, 1000)
		if err := gs.ProcessAction(game.Action{Type: game.ActionRaise, Amount: 200, PlayerIdx: 0}); err != nil {
			t.Fatal(err)
		}
		byCall, err := gs.TryAction(game.Action{Type: game.ActionCall, PlayerIdx: 1})
		if err != nil {
			t.Fatal(err)
		}
		byAllIn, err := gs.TryAction(game.Action{Type: game.ActionAllIn, PlayerIdx: 1})
		if err != nil {
			t.Fatal(err)
		}
		if !reflect.DeepEqual(byCall.Players, byAllIn.Players) || byCall.Players[1].Status != game.PlayerAllIn {
			t.Errorf("CALL left %+v, ALL-IN left %+v", byCall.Players[1], byAllIn.Players[1])
		}
	})
}
