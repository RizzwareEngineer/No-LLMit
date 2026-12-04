package api

import (
	"cmp"
	"fmt"
	"log"
	"strings"
	"time"

	"github.com/rizzwareengineer/no-LLMit/engine/client"
	"github.com/rizzwareengineer/no-LLMit/engine/game"
	"github.com/rizzwareengineer/no-LLMit/engine/history"
)

var askLLM = client.GetLLMDecision
var renderPrompt = client.RenderPrompt

func (t *Table) playTurn(day string) {
	t.mu.Lock()
	playerIdx := t.gs.CurrentPlayerIdx
	playerName := t.gs.Players[playerIdx].Name
	validActions := buildLLMValidActions(t.gs)
	req := buildDecisionRequest(t.gs, validActions)
	t.mu.Unlock()
	prompt, err := renderPrompt(req)
	if err != nil {
		log.Printf("%s: no prompt for the stream before the reply: %v", t.cfg.key(), err)
	}
	t.mu.Lock()
	t.recorder.beginDecision(t.gs, validActions)
	t.turns++
	turnNum := t.turns
	thinking := ServerMessage{Type: MsgLLMThinking, Payload: LLMThinkingPayload{
		Turn: turnNum, PlayerIdx: playerIdx, PlayerName: playerName,
		BudgetMs: int(t.turnBudget.Milliseconds()), startedAt: time.Now(), Prompt: prompt,
	}}
	t.turn, t.turnApplied = &thinking, false
	t.publish(thinking)
	t.mu.Unlock()

	start := time.Now()
	turn := decideLLMTurn(t.gs, func() (*client.LLMDecisionResponse, error) { return askLLM(req, t.turnBudget) })
	turn.prompt = prompt
	decision := turn.decision
	if decision.PromptVersion != "" {
		t.mu.Lock()
		t.promptVer, t.provider = decision.PromptVersion, decision.Provider
		t.mu.Unlock()
	}
	log.Printf("%s: %s: %s %d (%dms)", t.cfg.key(), playerName, decision.Action, decision.Amount, time.Since(start).Milliseconds())
	if remaining := t.paced(thinkingDuration) - time.Since(start); remaining > 0 {
		time.Sleep(remaining)
	}

	t.settle(day, decision.Retried)
	reason := t.publishAction(turn, turnNum, playerIdx, playerName, prompt)

	reasoning := time.Duration(len(reason))*25*time.Millisecond + 200*time.Millisecond
	t.sleep(min(max(reasoning, minReasoning), maxReasoning))

	t.mu.Lock()
	*t.gs = *turn.next
	t.recorder.endDecision(turn)
	if streetDueAfterAction(t.gs) {
		t.advanceStreet()
	}
	t.turnApplied = true
	t.publish(ServerMessage{Type: MsgGameState})
	t.mu.Unlock()

	t.showWinChances()
	t.sleep(postActionDelay)
}

func (t *Table) publishAction(turn llmTurn, turnNum, playerIdx int, playerName, prompt string) string {
	decision := turn.decision
	t.mu.Lock()
	reason := decision.Reason
	if turn.fallback {
		reason = ""
	}
	whole := LLMActionPayload{
		Turn:       turnNum,
		PlayerIdx:  playerIdx,
		PlayerName: playerName,
		Action:     turn.applied.Type,
		Amount:     turn.applied.Amount,
		Reason:     reason,
		Prompt:     cmp.Or(decision.Prompt, prompt),
		Reply:      decision.Raw,
		Status:     turn.status(),
		Retried:    decision.Retried,
	}
	live := whole
	if live.Prompt == prompt {
		live.Prompt = ""
	}
	acted := ServerMessage{Type: MsgLLMAction, Payload: live}
	t.turn = &ServerMessage{Type: MsgLLMAction, Payload: whole}
	t.publish(acted)
	t.mu.Unlock()
	return reason
}

type llmTurn struct {
	decision       *client.LLMDecisionResponse
	next           *game.GameState
	applied        history.AppliedAction
	serviceErr     bool
	fallback       bool
	rejected       bool
	fallbackReason string
	err            string
	prompt         string
	decidedAt      time.Time
}

func (t llmTurn) status() string {
	switch {
	case t.serviceErr || t.decision == nil || t.decision.Status == "":
		return history.StatusServiceError
	case t.rejected:
		return history.StatusEngineRejected
	}
	return t.decision.Status
}

func decideLLMTurn(gs *game.GameState, ask func() (*client.LLMDecisionResponse, error)) llmTurn {
	idx := gs.CurrentPlayerIdx
	name := gs.Players[idx].Name
	d, err := ask()
	decidedAt := time.Now().UTC()
	if err != nil {
		log.Printf("❌ LLM ERROR for %s: %v", name, err)
		next := fallbackAction(gs, idx)
		return llmTurn{
			decision:       &client.LLMDecisionResponse{Status: history.StatusServiceError},
			next:           next,
			applied:        appliedAction(next, idx),
			serviceErr:     true,
			fallback:       true,
			fallbackReason: "the LLM service failed: " + err.Error(),
			err:            err.Error(),
			decidedAt:      decidedAt,
		}
	}
	turn := llmTurn{decision: d, decidedAt: decidedAt}
	next, reason := checkLLMDecision(gs, idx, d)
	switch {
	case d.Status != history.StatusOK:
		log.Printf("%s: %s (%s), falling back", name, d.Status, d.Error)
		turn.fallbackReason = serviceFallbackReason(d)
	case reason != "":
		log.Printf("%s: service returned an unplayable move (%s), falling back", name, reason)
		turn.rejected = true
		turn.fallbackReason = fmt.Sprintf("the engine rejected %s %d: %s", d.Action, d.Amount, reason)
	}
	if d.Status != history.StatusOK || reason != "" {
		next, turn.fallback = fallbackAction(gs, idx), true
	}
	turn.next, turn.applied = next, appliedAction(next, idx)
	return turn
}

func serviceFallbackReason(d *client.LLMDecisionResponse) string {
	if d.Status == "" {
		return "the LLM service returned no status"
	}
	why := d.Error
	if n := len(d.Attempts); why == "" && n > 0 && d.Attempts[n-1].Problem != nil {
		why = *d.Attempts[n-1].Problem
	}
	if why == "" {
		return "the LLM service returned status " + d.Status
	}
	return "the LLM service returned status " + d.Status + ": " + why
}

func checkLLMDecision(gs *game.GameState, idx int, d *client.LLMDecisionResponse) (*game.GameState, string) {
	actionType, ok := ParseActionType(d.Action)
	if !ok {
		return nil, fmt.Sprintf("%q is not a legal action", d.Action)
	}
	next, err := gs.TryAction(game.Action{Type: actionType, Amount: d.Amount, PlayerIdx: idx})
	if err != nil {
		return nil, err.Error()
	}
	parsed := &history.ParsedAction{Action: d.Action, Amount: d.Amount}
	if applied := appliedAction(next, idx); !agrees(parsed, applied) {
		return nil, fmt.Sprintf("the engine would have played %s %d", applied.Type, applied.Amount)
	}
	return next, ""
}

func fallbackAction(gs *game.GameState, idx int) *game.GameState {
	if next, err := gs.TryAction(game.Action{Type: game.ActionCheck, PlayerIdx: idx}); err == nil {
		return next
	}
	next, _ := gs.TryAction(game.Action{Type: game.ActionFold, PlayerIdx: idx})
	return next
}

func buildLLMValidActions(gs *game.GameState) []game.LLMValidAction {
	validActions := gs.GetValidActions()
	var llmActions []game.LLMValidAction
	player := gs.Players[gs.CurrentPlayerIdx]

	for _, va := range validActions {
		llmAction := game.LLMValidAction{Type: va.Type.String()}
		switch va.Type {
		case game.ActionCall:
			llmAction.Amount = va.MinAmount
		case game.ActionRaise:
			llmAction.Type = gs.RaiseName()
			llmAction.Min = va.MinAmount
			llmAction.Max = va.MaxAmount
		case game.ActionAllIn:
			if toCall := gs.CurrentBet - player.CurrentBet; toCall >= player.Stack {
				llmActions = append(llmActions, game.LLMValidAction{Type: "CALL", Amount: player.Stack})
			}
			llmAction.Amount = va.MaxAmount
		}
		llmActions = append(llmActions, llmAction)
	}

	return llmActions
}

func buildDecisionRequest(gs *game.GameState, validActions []game.LLMValidAction) client.DecisionRequest {
	idx := gs.CurrentPlayerIdx
	you := gs.Players[idx]
	req := client.DecisionRequest{
		PlayerName: you.Name,
		SmallBlind: gs.Stakes.SmallBlind,
		BigBlind:   gs.Stakes.BigBlind,
		Seat:       idx,
		Position:   gs.PositionName(idx),
		HoleCards:  game.CardStrings(you.HoleCards),
		Pot:        gs.SimplifiedPotCalculation(),
		ToCall:     max(gs.CurrentBet-you.CurrentBet, 0),
		Stack:      you.Stack,
	}

	n := len(gs.Players)
	for i := 1; i <= n; i++ {
		s := (gs.ButtonIdx + i) % n
		if p := gs.Players[s]; len(p.HoleCards) > 0 {
			req.Seats = append(req.Seats, client.Seat{Seat: s, Position: gs.PositionName(s), Stack: p.Stack})
		}
	}

	board := game.CardStrings(gs.CommunityCards)
	boardSize := map[game.Street]int{game.StreetFlop: 3, game.StreetTurn: 4, game.StreetRiver: 5}
	pot, next := 0, 0
	for _, street := range []game.Street{game.StreetPreflop, game.StreetFlop, game.StreetTurn, game.StreetRiver} {
		if street > gs.Street {
			break
		}
		st := client.Street{Street: street.String(), Board: board[:min(boardSize[street], len(board))], Pot: pot, Actions: []client.StreetAction{}}
		for next < len(gs.LLMActionsThisHand) && gs.LLMActionsThisHand[next].Street == street {
			a := gs.LLMActionsThisHand[next]
			st.Actions = append(st.Actions, client.StreetAction{
				Seat:   a.Seat,
				Action: strings.ToLower(strings.ReplaceAll(a.Action, "-", "_")),
				Amount: a.Amount,
			})
			pot = a.Pot
			next++
		}
		req.Streets = append(req.Streets, st)
	}

	req.LegalActions = validActions
	return req
}
