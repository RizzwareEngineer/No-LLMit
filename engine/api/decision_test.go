package api

import (
	"fmt"
	"math/rand/v2"
	"reflect"
	"testing"

	"github.com/rizzwareengineer/no-LLMit/engine/client"
	"github.com/rizzwareengineer/no-LLMit/engine/game"
	"github.com/rizzwareengineer/no-LLMit/engine/history"
)

func threeHanded(t *testing.T, steps ...func(*game.GameState)) *game.GameState {
	t.Helper()
	gs := game.NewGame(game.GameConfig{
		PlayerNames:   []string{"A", "B", "C"},
		StartingStack: 2000,
		Stakes:        game.Stakes{SmallBlind: 5, BigBlind: 10},
	})
	if err := gs.StartHand(); err != nil {
		t.Fatal(err)
	}
	for _, step := range steps {
		step(gs)
	}
	return gs
}

func dealtWithStacks(t *testing.T, stacks ...int) *game.GameState {
	t.Helper()
	names := []string{"A", "B", "C", "D", "E", "F"}[:len(stacks)]
	gs := game.NewGame(game.GameConfig{PlayerNames: names, StartingStack: 1000, Stakes: game.Stakes{SmallBlind: 5, BigBlind: 10}, Seed: 20261129})
	for i, s := range stacks {
		gs.Players[i].Stack = s
	}
	gs.ButtonIdx = 0
	if err := gs.StartHand(); err != nil {
		t.Fatal(err)
	}
	return gs
}

func act(t *testing.T, at game.ActionType, amount int) func(*game.GameState) {
	return func(gs *game.GameState) {
		t.Helper()
		if err := gs.ProcessAction(game.Action{Type: at, Amount: amount, PlayerIdx: gs.CurrentPlayerIdx}); err != nil {
			t.Fatal(err)
		}
		if gs.NeedToAdvanceStreet() {
			gs.AdvanceStreet()
		}
	}
}

func TestDecisionRequestRetellsTheHandAsData(t *testing.T) {
	gs := threeHanded(t,
		act(t, game.ActionRaise, 30), act(t, game.ActionCall, 0), act(t, game.ActionCall, 0),
		act(t, game.ActionCheck, 0), act(t, game.ActionRaise, 40), act(t, game.ActionCall, 0), act(t, game.ActionFold, 0),
		act(t, game.ActionCheck, 0), act(t, game.ActionCheck, 0),
	)
	if gs.Street != game.StreetRiver {
		t.Fatalf("expected river, got %s", gs.Street)
	}
	req := buildDecisionRequest(gs)

	btn, sb, bb := gs.ButtonIdx, (gs.ButtonIdx+1)%3, (gs.ButtonIdx+2)%3
	if req.Seat != bb || req.Position != "BB" || req.PlayerName != gs.Players[bb].Name || len(req.HoleCards) != 2 {
		t.Errorf("acting player: %+v", req)
	}
	if req.SmallBlind != 5 || req.BigBlind != 10 || req.Pot != 170 || req.ToCall != 0 || req.Stack != 1930 {
		t.Errorf("situation: blinds %d/%d pot %d to call %d stack %d", req.SmallBlind, req.BigBlind, req.Pot, req.ToCall, req.Stack)
	}
	wantSeats := []client.Seat{{Seat: sb, Position: "SB", Stack: 1970}, {Seat: bb, Position: "BB", Stack: 1930}, {Seat: btn, Position: "BTN", Stack: 1930}}
	if !reflect.DeepEqual(req.Seats, wantSeats) {
		t.Errorf("seats clockwise from the small blind with current stacks:\n got %+v\nwant %+v", req.Seats, wantSeats)
	}

	if len(req.Streets) != 4 {
		t.Fatalf("want 4 streets, got %d", len(req.Streets))
	}
	wantPreflop := []client.StreetAction{
		{Seat: sb, Action: "post", Amount: 5}, {Seat: bb, Action: "post", Amount: 10},
		{Seat: btn, Action: "raise", Amount: 30}, {Seat: sb, Action: "call", Amount: 25}, {Seat: bb, Action: "call", Amount: 20},
	}
	if p := req.Streets[0]; !reflect.DeepEqual(p.Actions, wantPreflop) || p.Pot != 0 || len(p.Board) != 0 {
		t.Errorf("preflop: %+v", p)
	}
	wantFlop := []client.StreetAction{{Seat: sb, Action: "check"}, {Seat: bb, Action: "raise", Amount: 40}, {Seat: btn, Action: "call", Amount: 40}, {Seat: sb, Action: "fold"}}
	if f := req.Streets[1]; f.Pot != 90 || len(f.Board) != 3 || !reflect.DeepEqual(f.Actions, wantFlop) {
		t.Errorf("flop: %+v", f)
	}
	if tu := req.Streets[2]; tu.Pot != 170 || len(tu.Board) != 4 || len(tu.Actions) != 2 {
		t.Errorf("turn: %+v", tu)
	}
	if r := req.Streets[3]; r.Street != "river" || r.Pot != 170 || len(r.Board) != 5 || len(r.Actions) != 0 {
		t.Errorf("river: %+v", r)
	}

	wantLegal := []game.LegalAction{{Type: "FOLD"}, {Type: "CHECK"}, {Type: "BET", Min: 10, Max: 1930}, {Type: "ALL-IN", Amount: 1930}}
	if !reflect.DeepEqual(req.LegalActions, wantLegal) {
		t.Errorf("legal actions: %+v", req.LegalActions)
	}
}

func TestDecideLLMTurnFallsBackOnEveryBadStatus(t *testing.T) {
	for _, status := range []string{"illegal", "unparseable", "timeout", "api_error"} {
		gs := threeHanded(t)
		turn := decideLLMTurn(gs, func() (*client.LLMDecisionResponse, error) {
			r := missed(status, "RAISE", 15)
			return &r, nil
		})
		if !turn.fallback || turn.applied.Type != "FOLD" || turn.decision.Status != status {
			t.Errorf("%s: %+v", status, turn)
		}
	}
	gs := threeHanded(t, act(t, game.ActionCall, 0), act(t, game.ActionCall, 0))
	turn := decideLLMTurn(gs, func() (*client.LLMDecisionResponse, error) {
		return &client.LLMDecisionResponse{Action: "FOLD", Status: "api_error", Error: "502"}, nil
	})
	if !turn.fallback || turn.applied.Type != "CHECK" {
		t.Errorf("free check expected: %+v", turn)
	}
}

func TestEveryToldMoveIsPlayedAndTheRetoldHandAddsUp(t *testing.T) {
	t.Parallel()
	allIns, checked := 0, 0
	for _, h := range playRandomHands(t, 3, 40) {
		for _, a := range h.Actions {
			checked++
			if a.Parsed != nil && a.Parsed.Action == "ALL_IN" {
				allIns++
			}
		}
	}
	if allIns < 50 || checked < 1000 {
		t.Errorf("only %d all-ins and %d decisions checked", allIns, checked)
	}
}

func playRandomHands(t *testing.T, seed uint64, games int) []history.HandRecord {
	t.Helper()
	rng := rand.New(rand.NewPCG(seed, 4))
	reply := map[string]string{"FOLD": "FOLD", "CHECK": "CHECK", "CALL": "CALL", "BET": "RAISE", "RAISE": "RAISE", "ALL-IN": "ALL_IN"}
	var records []history.HandRecord
	for g := range games {
		names := []string{"A", "B", "C", "D", "E", "F"}[:2+g%5]
		gs := game.NewGame(game.GameConfig{PlayerNames: names, StartingStack: 1000, Stakes: game.Stakes{SmallBlind: 5, BigBlind: 10}, Seed: int64(seed)*1000 + int64(g) + 1})
		for i := range gs.Players {
			gs.Players[i].Stack = 1 + rng.IntN(400)
		}
		for range 40 {
			rebought := gs.RebuyBrokePlayers(400)
			before := startOf(gs).stacks
			if err := gs.StartHand(); err != nil {
				t.Fatal(err)
			}
			rec := newHandRecorder(gs, fmt.Sprintf("tbl_rand%d_%d", seed, g), "", rebought)
			for !gs.IsHandComplete() {
				if !gs.IsWaitingForAction() {
					gs.AdvanceStreet()
					continue
				}
				idx := gs.CurrentPlayerIdx
				legal := gs.LegalActions()
				req := buildDecisionRequest(gs)
				checkRetold(t, gs, req)
				rec.beginDecision(gs)

				l := legal[rng.IntN(len(legal))]
				amount := l.Amount
				switch {
				case l.Type == "ALL-IN":
					amount = []int{0, 1, -1, l.Amount, l.Amount * 3, 1_000_000_000}[rng.IntN(6)]
				case l.Max > 0 && rng.IntN(4) == 0:
					amount = l.Max
				case l.Max > 0:
					amount = l.Min + rng.IntN(l.Max-l.Min+1)
				case l.Type == "CALL":
					amount = rng.IntN(3000)
				}
				turn := decideLLMTurn(gs, func() (*client.LLMDecisionResponse, error) {
					return &client.LLMDecisionResponse{Action: reply[l.Type], Amount: amount, Status: "ok"}, nil
				})
				if turn.fallback {
					t.Fatalf("told %+v, replied %s %d: the engine fell back (%s)", l, reply[l.Type], amount, turn.fallbackReason)
				}
				if l.Type == "ALL-IN" && (turn.applied.Type != "ALL_IN" || turn.applied.Amount != l.Amount) {
					t.Fatalf("ALL_IN %d with ALL-IN %d legal was played as %+v", amount, l.Amount, turn.applied)
				}
				*gs = *turn.next
				rec.endDecision(turn)
				done := *gs.Players[idx].LastAction
				name := done.Name()
				if done.Type == game.ActionAllIn {
					name = "ALL_IN"
				}
				if turn.applied.Type != name || turn.applied.Amount != done.Amount {
					t.Fatalf("shown %+v, but the engine applied %s %d", turn.applied, name, done.Amount)
				}
				if gs.NeedToAdvanceStreet() {
					gs.AdvanceStreet()
				}
			}
			h, _ := rec.finish(gs)
			for _, a := range h.Actions {
				if a.Status != "ok" || !agrees(a.Parsed, a.Applied) {
					t.Fatalf("%s #%d: status %s, parsed %+v and applied %+v", h.HandID, a.N, a.Status, a.Parsed, a.Applied)
				}
			}
			sum := 0
			for _, s := range h.Seats {
				if net := h.Result.Net[s.Seat]; net != gs.Players[s.Seat].Stack-before[s.Seat] {
					t.Fatalf("%s: seat %d saved net %d, the engine moved its stack by %d", h.HandID, s.Seat, net, gs.Players[s.Seat].Stack-before[s.Seat])
				}
				sum += h.Result.Net[s.Seat]
			}
			if sum != 0 {
				t.Fatalf("%s: saved nets add up to %d", h.HandID, sum)
			}
			records = append(records, h)
		}
	}
	return records
}

func checkRetold(t *testing.T, gs *game.GameState, req client.DecisionRequest) {
	t.Helper()
	pot := 0
	var bets map[int]int
	for _, st := range req.Streets {
		if st.Pot != pot {
			t.Fatalf("%s is told to start with %d in the pot, the streets before add up to %d", st.Street, st.Pot, pot)
		}
		bets = map[int]int{}
		for _, a := range st.Actions {
			switch a.Action {
			case "post", "call":
				bets[a.Seat] += a.Amount
			case "raise", "all_in":
				bets[a.Seat] = a.Amount
			}
		}
		for _, b := range bets {
			pot += b
		}
	}
	if pot != req.Pot {
		t.Fatalf("the retold hand adds up to %d, the request says pot %d", pot, req.Pot)
	}
	top := 0
	if len(req.Streets) == 1 {
		top = req.BigBlind
	}
	for _, b := range bets {
		top = max(top, b)
	}
	if want := top - bets[req.Seat]; req.ToCall != want {
		t.Fatalf("to call %d, the retold street says %d", req.ToCall, want)
	}
	for _, s := range req.Seats {
		if s.Stack != gs.Players[s.Seat].Stack {
			t.Fatalf("seat %d is told it has %d, it has %d", s.Seat, s.Stack, gs.Players[s.Seat].Stack)
		}
	}
}
