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
	case a.ToCall != amountToCall(gs, p):
		return fmt.Errorf("decision %d: %d to call, the record says %d", a.N, amountToCall(gs, p), a.ToCall)
	case a.StackBefore != p.Stack:
		return fmt.Errorf("decision %d: stack %d, the record says %d", a.N, p.Stack, a.StackBefore)
	case a.PotBefore != gs.SimplifiedPotCalculation():
		return fmt.Errorf("decision %d: pot %d, the record says %d", a.N, gs.SimplifiedPotCalculation(), a.PotBefore)
	}
	return nil
}

type replay struct {
	rec   history.HandRecord
	gs    *game.GameState
	rows  []TablePayload
	turn  *TurnPayload
	turns int
	shown map[int]bool
}

func ReplayHand(rec history.HandRecord) ([]TablePayload, error) {
	r := &replay{rec: rec, shown: map[int]bool{}}
	if err := r.play(); err != nil {
		return nil, fmt.Errorf("hand %s: %w", rec.HandID, err)
	}
	return r.rows, nil
}

func (r *replay) play() error {
	gs, err := whyGame(r.rec)
	if err != nil {
		return err
	}
	r.gs = gs
	r.show()
	if err := playOut(gs, r.settleStreet, r.takeTurn); err != nil {
		return err
	}
	return r.checkEnd()
}

func (r *replay) show() {
	r.rows = append(r.rows, whyRow(r.gs, r.shown, r.rec.Config.StartingStack, r.turn))
}

func (r *replay) settleStreet() {
	r.gs.AdvanceStreet()
	r.show()
}

func (r *replay) takeTurn() error {
	idx := r.gs.CurrentPlayerIdx
	p := r.gs.Players[idx]
	if r.turns >= len(r.rec.Actions) {
		return fmt.Errorf("the game asks %s to act after the last recorded decision", p.Name)
	}
	a := r.rec.Actions[r.turns]
	r.turns++
	if err := checkDecision(r.gs, p, idx, r.turns, a); err != nil {
		return err
	}
	thinking := TurnPayload{Turn: r.turns, PlayerIdx: idx, PlayerName: p.Name, BudgetMs: int(client.DefaultTurnBudget.Milliseconds())}
	r.turn = &thinking
	r.show()

	next, err := playRecorded(r.gs, a, idx)
	if err != nil {
		return err
	}
	moved := thinking
	moved.Move = saidMove(a)
	r.turn = &moved
	r.show()

	r.shown[idx] = calledAllIn(a)
	*r.gs = *next
	if streetDueAfterAction(r.gs) {
		r.gs.AdvanceStreet()
	}
	played := moved
	played.Applied = true
	r.turn = &played
	r.show()
	return nil
}

func playRecorded(gs *game.GameState, a history.ActionRecord, idx int) (*game.GameState, error) {
	act, ok := whyAction(a.Applied, idx)
	if !ok {
		return nil, fmt.Errorf("decision %d: %q is not an action", a.N, a.Applied.Type)
	}
	next, err := gs.TryAction(act)
	if err != nil {
		return nil, fmt.Errorf("decision %d: the game rejects %s %d: %v", a.N, a.Applied.Type, a.Applied.Amount, err)
	}
	if applied := appliedAction(next, idx); applied != a.Applied {
		return nil, fmt.Errorf("decision %d: the game applied %v, the record says %v", a.N, applied, a.Applied)
	}
	return next, nil
}

func saidMove(a history.ActionRecord) *MovePayload {
	said := &MovePayload{Action: a.Applied.Type, Amount: a.Applied.Amount, Status: a.Status, Retried: a.Retried}
	if a.Status == history.StatusOK && a.Parsed != nil {
		said.Reason = a.Parsed.Reason
	}
	if calledAllIn(a) {
		said.Action, said.Amount = a.Parsed.Action, 0
	}
	return said
}

func (r *replay) checkEnd() error {
	if !r.gs.IsHandComplete() {
		return fmt.Errorf("the hand stalls on the %s", r.gs.Street)
	}
	if r.turns != len(r.rec.Actions) {
		return fmt.Errorf("the hand ends after %d decisions, the record has %d", r.turns, len(r.rec.Actions))
	}
	if got := game.CardStrings(r.gs.CommunityCards); !slices.Equal(got, r.rec.Board) {
		return fmt.Errorf("the board is %v, the record says %v", got, r.rec.Board)
	}
	net := map[int]int{}
	for _, s := range r.rec.Seats {
		net[s.Seat] = r.gs.Players[s.Seat].Stack - s.StackStart
	}
	if !maps.Equal(net, r.rec.Result.Net) {
		return fmt.Errorf("the net per seat is %v, the record says %v", net, r.rec.Result.Net)
	}
	return nil
}
