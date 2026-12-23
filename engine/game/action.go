package game

import (
	"errors"
	"fmt"
	"slices"
)

type LegalAction struct {
	Type   string `json:"type"`
	Amount int    `json:"amount,omitempty"`
	Min    int    `json:"min,omitempty"`
	Max    int    `json:"max,omitempty"`
}

func (gs *GameState) LegalActions() []LegalAction {
	if !gs.IsWaitingForAction() {
		return nil
	}
	player := &gs.Players[gs.CurrentPlayerIdx]
	toCall, allIn := gs.CurrentBet-player.CurrentBet, player.CurrentBet+player.Stack
	legal := []LegalAction{{Type: ActionFold.String()}}
	if toCall == 0 {
		legal = append(legal, LegalAction{Type: ActionCheck.String()})
	} else {
		legal = append(legal, LegalAction{Type: ActionCall.String(), Amount: min(toCall, player.Stack)})
	}
	mayRaise := gs.raiseRefusal(player) == nil
	if smallest := gs.CurrentBet + gs.MinRaise; mayRaise && allIn >= smallest {
		legal = append(legal, LegalAction{Type: gs.RaiseName(), Min: smallest, Max: allIn})
	}
	if mayRaise || player.Stack <= toCall {
		legal = append(legal, LegalAction{Type: ActionAllIn.String(), Amount: allIn})
	}
	return legal
}

func (gs *GameState) ProcessAction(action Action) error {
	if gs.CurrentPlayerIdx != action.PlayerIdx {
		return fmt.Errorf("not player %d's turn, current player is %d", action.PlayerIdx, gs.CurrentPlayerIdx)
	}

	player := &gs.Players[gs.CurrentPlayerIdx]
	if player.Status != PlayerActive {
		return fmt.Errorf("player %d cannot act (status: %s)", action.PlayerIdx, player.Status)
	}

	applied, err := gs.play(player, action)
	if err != nil {
		return err
	}
	applied.PlayerIdx, applied.Street = action.PlayerIdx, gs.Street
	player.LastAction = &applied
	player.HasActedThisRound = applied.Type != ActionFold
	gs.recordActionForLLMs(action.PlayerIdx, applied.Type.String(), applied.Amount)
	gs.askNextAfter(action.PlayerIdx)
	return nil
}

func (gs *GameState) play(player *Player, action Action) (Action, error) {
	toCall := gs.CurrentBet - player.CurrentBet
	switch action.Type {
	case ActionFold:
		player.Status = PlayerFolded
		return Action{Type: ActionFold}, nil
	case ActionCheck:
		if toCall > 0 {
			return Action{}, fmt.Errorf("cannot check, must call %d", toCall)
		}
		return Action{Type: ActionCheck}, nil
	case ActionCall:
		if toCall <= 0 {
			return Action{}, errors.New("nothing to call, use check")
		}
		if toCall >= player.Stack {
			return gs.playAllIn(player)
		}
		player.putIn(toCall)
		return Action{Type: ActionCall, Amount: toCall}, nil
	case ActionRaise:
		return gs.playRaise(player, action.Amount)
	case ActionAllIn:
		return gs.playAllIn(player)
	}
	return Action{}, fmt.Errorf("unknown action type: %d", action.Type)
}

func (gs *GameState) playRaise(player *Player, total int) (Action, error) {
	if err := gs.raiseRefusal(player); err != nil {
		return Action{}, err
	}
	raise, needed := total-gs.CurrentBet, total-player.CurrentBet
	switch {
	case raise < gs.MinRaise && needed < player.Stack:
		return Action{}, fmt.Errorf("raise must be at least %d (minimum raise), you raised %d", gs.MinRaise, raise)
	case needed > player.Stack:
		return Action{}, fmt.Errorf("not enough chips: need %d, have %d", needed, player.Stack)
	case needed == player.Stack:
		return gs.playAllIn(player)
	}
	applied := Action{Type: ActionRaise, Amount: total, Bet: gs.CurrentBet == 0}
	player.putIn(needed)
	gs.raiseBetTo(total)
	return applied, nil
}

func (gs *GameState) playAllIn(player *Player) (Action, error) {
	total := player.CurrentBet + player.Stack
	if total > gs.CurrentBet {
		if err := gs.raiseRefusal(player); err != nil {
			return Action{}, err
		}
	}
	player.putIn(player.Stack)
	if total > gs.CurrentBet {
		gs.raiseBetTo(total)
	}
	return Action{Type: ActionAllIn, Amount: total}, nil
}

func (gs *GameState) raiseBetTo(total int) {
	for i := range gs.Players {
		if p := &gs.Players[i]; p.canAct() {
			p.RaiseClosed = (p.HasActedThisRound || p.RaiseClosed) && total-p.CurrentBet < gs.MinRaise
			p.HasActedThisRound = false
		}
	}
	gs.MinRaise = max(gs.MinRaise, total-gs.CurrentBet)
	gs.CurrentBet = total
}

var (
	errRaiseClosed   = errors.New("an all-in for less than a full raise does not reopen raising; call or fold")
	errNobodyAnswers = errors.New("no opponent can answer a raise; call or fold")
)

func (gs *GameState) raiseRefusal(player *Player) error {
	if player.RaiseClosed {
		return errRaiseClosed
	}
	if gs.CountAbleToAct() < 2 {
		return errNobodyAnswers
	}
	return nil
}

func (gs *GameState) TryAction(action Action) (*GameState, error) {
	next := *gs
	next.Players = slices.Clone(gs.Players)
	next.LLMActionsThisHand = slices.Clone(gs.LLMActionsThisHand)
	if err := next.ProcessAction(action); err != nil {
		return nil, err
	}
	return &next, nil
}

func (gs *GameState) RaiseName() string {
	if gs.CurrentBet == 0 {
		return "BET"
	}
	return "RAISE"
}

func (gs *GameState) askNextAfter(seat int) {
	gs.CurrentPlayerIdx = -1
	if !gs.isBettingRoundComplete() {
		gs.CurrentPlayerIdx = gs.nextSeat(seat, Player.mustAct)
	}
}

func (gs *GameState) isBettingRoundComplete() bool {
	next := gs.nextSeat(gs.ButtonIdx, Player.mustAct)
	if next < 0 || gs.CountInHand() <= 1 {
		return true
	}
	if gs.CountAbleToAct() > 1 {
		return false
	}
	return !slices.ContainsFunc(gs.Players, func(p Player) bool {
		return p.inHand() && p.CurrentBet > gs.Players[next].CurrentBet
	})
}

func (gs *GameState) CountInHand() int { return gs.count(Player.inHand) }

func (gs *GameState) CountAbleToAct() int { return gs.count(Player.canAct) }

func (gs *GameState) count(holds func(Player) bool) int {
	n := 0
	for _, p := range gs.Players {
		if holds(p) {
			n++
		}
	}
	return n
}

func (gs *GameState) resetBettingRound() {
	for i := range gs.Players {
		gs.Players[i].HasActedThisRound = false
		gs.Players[i].RaiseClosed = false
	}
	gs.CurrentBet = 0
	gs.MinRaise = gs.Stakes.BigBlind
}
