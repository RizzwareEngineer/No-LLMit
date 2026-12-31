package api

import (
	"cmp"
	"fmt"
	"slices"
	"time"

	"github.com/rizzwareengineer/no-LLMit/engine/client"
	"github.com/rizzwareengineer/no-LLMit/engine/game"
	"github.com/rizzwareengineer/no-LLMit/engine/history"
	"github.com/rizzwareengineer/no-LLMit/engine/stats"
)

type handRecorder struct {
	record     history.HandRecord
	prompts    []history.HandPrompt
	promptInfo client.PromptInfo
}

func newHandRecorder(gs *game.GameState, tableID, tableKey string, startingStack int, engineCommit string, rebought []int) *handRecorder {
	r := &handRecorder{record: history.HandRecord{
		Schema:     history.Schema,
		HandID:     fmt.Sprintf("%s-%06d", tableID, gs.HandNumber),
		TableID:    tableID,
		TableKey:   tableKey,
		HandNumber: gs.HandNumber,
		StartedAt:  time.Now().UTC(),
		Config:     history.HandConfig{SmallBlind: gs.Stakes.SmallBlind, BigBlind: gs.Stakes.BigBlind, StartingStack: startingStack, Memory: "none", EngineCommit: engineCommit},
		ButtonSeat: gs.ButtonIdx,
		Deck:       gs.DeckOrder(),
		Board:      []string{},
		Actions:    []history.ActionRecord{},
	}}

	for i, p := range gs.Players {
		if len(p.HoleCards) == 0 {
			continue
		}
		r.record.Seats = append(r.record.Seats, history.SeatRecord{
			Seat:       i,
			Name:       p.Name,
			Position:   gs.PositionName(i),
			StackStart: p.Stack + p.TotalBetThisHand,
			HoleCards:  game.CardStrings(p.HoleCards),
			Rebought:   slices.Contains(rebought, i),
		})
		if p.TotalBetThisHand > 0 {
			r.record.Blinds = append(r.record.Blinds, history.BlindRecord{Seat: i, Amount: p.TotalBetThisHand})
		}
	}
	return r
}

func (r *handRecorder) recordDecision(gs *game.GameState, turn llmTurn) history.ActionRecord {
	d := turn.decision
	idx := gs.CurrentPlayerIdx
	player := gs.Players[idx]
	n := len(r.record.Actions) + 1
	decidedAt := turn.decidedAt.UTC()
	a := history.ActionRecord{
		N:              n,
		Street:         gs.Street.String(),
		Seat:           idx,
		Player:         player.Name,
		PotBefore:      gs.PotTotal(),
		ToCall:         gs.ToCall(player),
		StackBefore:    player.Stack,
		LegalActions:   gs.LegalActions(),
		PromptID:       fmt.Sprintf("%s-%02d", r.record.HandID, n),
		PromptVersion:  d.PromptVersion,
		ModelRequested: nonEmpty(d.ModelRequested),
		Parsed:         turn.parsed(),
		Applied:        turn.applied,
		Status:         turn.status(),
		Retried:        turn.retried(),
		Error:          nonEmpty(cmp.Or(turn.err, d.Error)),
		FallbackReason: nonEmpty(turn.fallbackReason),
		DecidedAt:      &decidedAt,
		Attempts:       []history.AttemptRecord{},
	}
	if !turn.serviceErr {
		latency := d.LatencyMs
		a.LatencyMs = &latency
	}
	p := history.HandPrompt{PromptID: a.PromptID, N: n, Prompt: cmp.Or(d.Prompt, turn.prompt), Attempts: []history.PromptAttempt{}}
	for _, at := range d.Attempts {
		a.Attempts = append(a.Attempts, at.AttemptRecord)
		pa := history.PromptAttempt{Attempt: at.Attempt, Raw: at.Raw, Reasoning: at.Reasoning}
		if at.Attempt > 1 {
			p.RetryPrompt = at.RetryPrompt
			pa.RetryPrompt = nonEmpty(p.RetryPrompt)
		}
		if at.Model != nil {
			a.Model = *at.Model
		}
		p.Attempts = append(p.Attempts, pa)
		p.RawReply = ""
		if at.Raw != nil {
			p.RawReply = *at.Raw
		}
	}
	r.record.Actions = append(r.record.Actions, a)
	r.prompts = append(r.prompts, p)

	if r.promptInfo.PromptVersion == "" {
		r.promptInfo = d.PromptInfo
	}
	for i := range r.record.Seats {
		if s := &r.record.Seats[i]; s.Seat == a.Seat {
			s.Model = cmp.Or(a.Model, s.Model)
			s.ModelRequested = cmp.Or(a.ModelRequested, s.ModelRequested)
		}
	}
	return a
}

func nonEmpty(s string) *string {
	if s == "" {
		return nil
	}
	return &s
}

func agrees(parsed *history.ParsedAction, applied history.AppliedAction) bool {
	if parsed == nil {
		return false
	}
	switch parsed.Action {
	case "RAISE":
		return (applied.Type == "RAISE" || applied.Type == "BET" || applied.Type == "ALL_IN") && applied.Amount == parsed.Amount
	case "CALL":
		return applied.Type == "CALL" || applied.Type == "ALL_IN"
	case "FOLD", "CHECK", "ALL_IN":
		return applied.Type == parsed.Action
	}
	return false
}

func (r *handRecorder) finish(gs *game.GameState) (history.HandRecord, []history.HandPrompt) {
	r.record.EndedAt = time.Now().UTC()
	r.record.Config.Provider, r.record.Config.PromptVersion = r.promptInfo.Provider, r.promptInfo.PromptVersion
	r.record.Board = game.CardStrings(gs.CommunityCards)

	wentToShowdown := gs.CountInHand() > 1
	r.record.Result = history.HandResult{Pots: []history.PotRecord{}, Uncalled: []history.UncalledRecord{}, Showdown: []history.ShowdownRecord{}, Net: map[int]int{}}
	for _, pot := range gs.Pots {
		saved := history.PotRecord{Amount: pot.Amount, EligibleSeats: pot.EligiblePlayers}
		for _, w := range pot.Winners {
			saved.WinnerSeats = append(saved.WinnerSeats, w.PlayerIdx)
		}
		r.record.Result.Pots = append(r.record.Result.Pots, saved)
	}
	for _, u := range gs.Uncalled {
		r.record.Result.Uncalled = append(r.record.Result.Uncalled, history.UncalledRecord{Seat: u.PlayerIdx, Amount: u.Amount})
	}

	for _, seat := range r.record.Seats {
		p := gs.Players[seat.Seat]
		r.record.Result.Net[seat.Seat] = p.Stack - seat.StackStart
		if wentToShowdown && p.InHand() {
			r.record.Result.Showdown = append(r.record.Result.Showdown, history.ShowdownRecord{
				Seat:      seat.Seat,
				HoleCards: seat.HoleCards,
				Hand:      game.DescribeHand(game.EvaluateHand(slices.Concat(p.HoleCards, gs.CommunityCards))),
			})
		}
	}
	r.record.AIEV = stats.AIEV(r.record)
	return r.record, r.prompts
}

func appliedAction(next *game.GameState, idx int) history.AppliedAction {
	applied := next.Players[idx].LastMove
	return history.AppliedAction{Type: applied.Name, Amount: applied.Amount}
}
