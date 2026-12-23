package api

import (
	"fmt"
	"maps"
	"slices"

	"github.com/rizzwareengineer/no-LLMit/engine/client"
	"github.com/rizzwareengineer/no-LLMit/engine/game"
	"github.com/rizzwareengineer/no-LLMit/engine/history"
)

func whyRow(gs *game.GameState, shown map[int]bool, startingStack int, turn *TurnPayload) TablePayload {
	p := ConvertGameState(gs)
	for seat, allIn := range shown {
		if allIn && gs.Players[seat].LastAction != nil {
			p.Players[seat].LastAction = game.ActionAllIn.String()
			p.Players[seat].LastAmount = 0
		}
	}
	return TablePayload{StartingStack: startingStack, State: p, Turn: turn, ButtonCards: []ButtonCardPayload{}}
}

func whyAction(a history.AppliedAction, idx int) (game.Action, bool) {
	t, ok := ParseActionType(a.Type)
	if a.Type == "BET" {
		t, ok = game.ActionRaise, true
	}
	return game.Action{Type: t, Amount: a.Amount, PlayerIdx: idx}, ok
}

func calledAllIn(a history.ActionRecord) bool {
	return a.Parsed != nil && a.Parsed.Action == "ALL_IN" && a.Applied.Type == "CALL"
}

func whyGame(rec history.HandRecord) (*game.GameState, error) {
	n := 0
	for _, s := range rec.Seats {
		n = max(n, s.Seat+1)
	}
	names := make([]string, n)
	for _, s := range rec.Seats {
		names[s.Seat] = s.Name
	}
	gs := game.NewGame(game.GameConfig{PlayerNames: names, Stakes: game.Stakes{SmallBlind: rec.Config.SmallBlind, BigBlind: rec.Config.BigBlind}})
	gs.GameStartTime = rec.StartedAt
	for _, s := range rec.Seats {
		gs.Players[s.Seat].Stack = s.StackStart
	}
	gs.ButtonIdx = rec.ButtonSeat
	if err := gs.StartHandWithDeck(rec.Deck); err != nil {
		return nil, fmt.Errorf("the game would not deal: %v", err)
	}
	gs.HandNumber = rec.HandNumber
	for _, s := range rec.Seats {
		p := gs.Players[s.Seat]
		if got := game.CardStrings(p.HoleCards); !slices.Equal(got, s.HoleCards) {
			return nil, fmt.Errorf("seat %d was dealt %v, the record says %v", s.Seat, got, s.HoleCards)
		}
		if got := gs.PositionName(s.Seat); got != s.Position {
			return nil, fmt.Errorf("seat %d sits %s, the record says %s", s.Seat, got, s.Position)
		}
	}
	for _, b := range rec.Blinds {
		if got := gs.Players[b.Seat].CurrentBet; got != b.Amount {
			return nil, fmt.Errorf("seat %d posted %d, the record says %d", b.Seat, got, b.Amount)
		}
	}
	return gs, nil
}

func checkDecision(gs *game.GameState, p game.Player, idx, turns int, a history.ActionRecord) error {
	switch {
	case a.N != turns:
		return fmt.Errorf("decision %d is numbered %d", turns, a.N)
	case a.Seat != idx:
		return fmt.Errorf("decision %d: the game asks seat %d, the record has seat %d", a.N, idx, a.Seat)
	case a.Player != p.Name:
		return fmt.Errorf("decision %d: %s sits there, the record says %s", a.N, p.Name, a.Player)
	case a.Street != gs.Street.String():
		return fmt.Errorf("decision %d: the game is on the %s, the record on the %s", a.N, gs.Street, a.Street)
	case a.ToCall != max(gs.CurrentBet-p.CurrentBet, 0):
		return fmt.Errorf("decision %d: %d to call, the record says %d", a.N, max(gs.CurrentBet-p.CurrentBet, 0), a.ToCall)
	case a.StackBefore != p.Stack:
		return fmt.Errorf("decision %d: stack %d, the record says %d", a.N, p.Stack, a.StackBefore)
	case a.PotBefore != gs.SimplifiedPotCalculation():
		return fmt.Errorf("decision %d: pot %d, the record says %d", a.N, gs.SimplifiedPotCalculation(), a.PotBefore)
	}
	return nil
}

func ReplayHand(rec history.HandRecord) ([]TablePayload, error) {
	fail := func(format string, args ...any) ([]TablePayload, error) {
		return nil, fmt.Errorf("hand %s: %s", rec.HandID, fmt.Sprintf(format, args...))
	}
	gs, err := whyGame(rec)
	if err != nil {
		return fail("%v", err)
	}

	var rows []TablePayload
	var turn *TurnPayload
	shown := map[int]bool{}
	add := func() { rows = append(rows, whyRow(gs, shown, rec.Config.StartingStack, turn)) }
	add()

	turns := 0
	for settled := 0; ; {
		if settled < 5 && streetDue(gs) {
			gs.AdvanceStreet()
			add()
			settled++
			continue
		}
		if gs.IsHandComplete() || !gs.IsWaitingForAction() {
			break
		}
		if turns >= len(rec.Actions) {
			return fail("the game asks %s to act after the last recorded decision", gs.Players[gs.CurrentPlayerIdx].Name)
		}
		a := rec.Actions[turns]
		turns++
		idx := gs.CurrentPlayerIdx
		p := gs.Players[idx]
		if err := checkDecision(gs, p, idx, turns, a); err != nil {
			return fail("%v", err)
		}
		thinking := TurnPayload{Turn: turns, PlayerIdx: idx, PlayerName: p.Name, BudgetMs: int(client.DefaultTurnBudget.Milliseconds())}
		turn = &thinking
		add()
		act, ok := whyAction(a.Applied, idx)
		if !ok {
			return fail("decision %d: %q is not an action", a.N, a.Applied.Type)
		}
		next, err := gs.TryAction(act)
		if err != nil {
			return fail("decision %d: the game rejects %s %d: %v", a.N, a.Applied.Type, a.Applied.Amount, err)
		}
		applied := appliedAction(next, idx)
		if applied != a.Applied {
			return fail("decision %d: the game applied %v, the record says %v", a.N, applied, a.Applied)
		}
		said := &MovePayload{Action: applied.Type, Amount: applied.Amount, Status: a.Status, Retried: a.Retried}
		if a.Status == history.StatusOK && a.Parsed != nil {
			said.Reason = a.Parsed.Reason
		}
		wasAllIn := calledAllIn(a)
		if wasAllIn {
			said.Action, said.Amount = a.Parsed.Action, 0
		}
		moved := thinking
		moved.Move = said
		turn = &moved
		add()
		shown[idx] = wasAllIn
		*gs = *next
		if streetDueAfterAction(gs) {
			gs.AdvanceStreet()
		}
		played := moved
		played.Applied = true
		turn = &played
		add()
	}

	if !gs.IsHandComplete() {
		return fail("the hand stalls on the %s", gs.Street)
	}
	if turns != len(rec.Actions) {
		return fail("the hand ends after %d decisions, the record has %d", turns, len(rec.Actions))
	}
	if got := game.CardStrings(gs.CommunityCards); !slices.Equal(got, rec.Board) {
		return fail("the board is %v, the record says %v", got, rec.Board)
	}
	net := map[string]int{}
	for _, s := range rec.Seats {
		if d := gs.Players[s.Seat].Stack - s.StackStart; d != 0 {
			net[fmt.Sprint(s.Seat)] = d
		}
	}
	if !maps.Equal(net, rec.Result.Net) {
		return fail("the net per seat is %v, the record says %v", net, rec.Result.Net)
	}
	return rows, nil
}
