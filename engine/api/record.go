package api

import (
	"cmp"
	"fmt"
	"os"
	"runtime/debug"
	"slices"
	"time"

	"github.com/rizzwareengineer/no-LLMit/engine/game"
	"github.com/rizzwareengineer/no-LLMit/engine/history"
	"github.com/rizzwareengineer/no-LLMit/engine/stats"
)

type HandPrompt struct {
	PromptID    string          `json:"prompt_id"`
	N           int             `json:"n"`
	Prompt      string          `json:"prompt"`
	RawReply    string          `json:"raw_reply"`
	RetryPrompt string          `json:"retry_prompt,omitempty"`
	Attempts    []PromptAttempt `json:"attempts"`
}

type PromptAttempt struct {
	Attempt     int     `json:"attempt"`
	Raw         *string `json:"raw"`
	Reasoning   *string `json:"reasoning"`
	RetryPrompt *string `json:"retry_prompt"`
}

type handRecorder struct {
	record  history.HandRecord
	prompts []HandPrompt
	pending *history.ActionRecord
}

func newHandRecorder(gs *game.GameState, tableID, tableKey string, rebought []int) *handRecorder {
	r := &handRecorder{record: history.HandRecord{
		Schema:     history.Schema,
		HandID:     fmt.Sprintf("%s-%06d", tableID, gs.HandNumber),
		TableID:    tableID,
		TableKey:   tableKey,
		HandNumber: gs.HandNumber,
		StartedAt:  time.Now().UTC(),
		Config:     history.HandConfig{SmallBlind: gs.Stakes.SmallBlind, BigBlind: gs.Stakes.BigBlind, Memory: "none", EngineCommit: buildCommit()},
		ButtonSeat: gs.ButtonIdx,
		Deck:       gs.DeckOrder(),
		Board:      []string{},
		Actions:    []history.ActionRecord{},
	}}

	isRebought := map[int]bool{}
	for _, i := range rebought {
		isRebought[i] = true
	}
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
			Rebought:   isRebought[i],
		})
		if p.TotalBetThisHand > 0 {
			r.record.Blinds = append(r.record.Blinds, history.BlindRecord{Seat: i, Amount: p.TotalBetThisHand})
		}
	}
	return r
}

func (r *handRecorder) beginDecision(gs *game.GameState, legal []game.LLMValidAction) {
	idx := gs.CurrentPlayerIdx
	p := gs.Players[idx]
	n := len(r.record.Actions) + 1
	r.pending = &history.ActionRecord{
		N:            n,
		Street:       gs.Street.String(),
		Seat:         idx,
		Player:       p.Name,
		PotBefore:    gs.SimplifiedPotCalculation(),
		ToCall:       max(gs.CurrentBet-p.CurrentBet, 0),
		StackBefore:  p.Stack,
		LegalActions: legal,
		PromptID:     fmt.Sprintf("%s-%02d", r.record.HandID, n),
	}
	r.prompts = append(r.prompts, HandPrompt{PromptID: r.pending.PromptID, N: n, Attempts: []PromptAttempt{}})
}

func appliedAction(next *game.GameState, idx int) history.AppliedAction {
	applied := next.Players[idx].LastAction
	name := applied.Name()
	if applied.Type == game.ActionAllIn {
		name = "ALL_IN"
	}
	return history.AppliedAction{Type: name, Amount: applied.Amount}
}

func (r *handRecorder) endDecision(turn llmTurn) {
	d := turn.decision
	a := r.pending
	if a == nil {
		return
	}
	r.pending = nil

	if d.Action != "" {
		a.Parsed = &history.ParsedAction{Action: d.Action, Amount: d.Amount, Reason: d.Reason}
	}
	if !turn.serviceErr {
		latency := d.LatencyMs
		a.LatencyMs = &latency
	}
	a.TokensIn, a.TokensOut, a.CostUSD = d.TokensIn, d.TokensOut, d.CostUSD
	a.Retried = d.Retried
	a.Status = turn.status()
	a.PromptVersion, a.Model, a.UpstreamProvider, a.ReasoningTokens = d.PromptVersion, d.Model, d.UpstreamProvider, d.ReasoningTokens
	a.Applied = turn.applied
	decidedAt := turn.decidedAt.UTC()
	a.DecidedAt = &decidedAt
	a.ModelRequested = nonEmpty(d.ModelRequested)
	a.Error = nonEmpty(cmp.Or(turn.err, d.Error))
	a.FallbackReason = nonEmpty(turn.fallbackReason)
	a.Attempts = []history.AttemptRecord{}

	p := &r.prompts[len(r.prompts)-1]
	p.Prompt, p.RetryPrompt = cmp.Or(d.Prompt, turn.prompt), d.RetryPrompt
	if len(d.Attempts) == 0 {
		p.RawReply = d.Raw
	}
	for _, at := range d.Attempts {
		a.Attempts = append(a.Attempts, at.AttemptRecord)
		pa := PromptAttempt{Attempt: at.Attempt, Raw: at.Raw, Reasoning: at.Reasoning}
		if at.Attempt > 1 {
			pa.RetryPrompt = nonEmpty(d.RetryPrompt)
		}
		p.Attempts = append(p.Attempts, pa)
		p.RawReply = ""
		if at.Raw != nil {
			p.RawReply = *at.Raw
		}
	}
	r.record.Actions = append(r.record.Actions, *a)

	if r.record.Config.Provider == "" {
		r.record.Config.Provider = d.Provider
		r.record.Config.PromptVersion = d.PromptVersion
	}
	for i := range r.record.Seats {
		if r.record.Seats[i].Seat != a.Seat {
			continue
		}
		if d.Model != "" {
			r.record.Seats[i].Model = d.Model
		}
		if a.ModelRequested != nil {
			r.record.Seats[i].ModelRequested = a.ModelRequested
		}
	}
}

var engineCommit string

func buildCommit() string {
	if v := cmp.Or(engineCommit, os.Getenv("ENGINE_COMMIT"), os.Getenv("RAILWAY_GIT_COMMIT_SHA")); v != "" {
		return v
	}
	if info, ok := debug.ReadBuildInfo(); ok {
		for _, s := range info.Settings {
			if s.Key == "vcs.revision" {
				return s.Value
			}
		}
	}
	return ""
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

func (r *handRecorder) finish(gs *game.GameState) (history.HandRecord, []HandPrompt) {
	r.record.EndedAt = time.Now().UTC()
	r.record.Board = game.CardStrings(gs.CommunityCards)

	wentToShowdown := gs.CountActivePlayers() > 1
	r.record.Result = history.HandResult{Pots: []history.PotRecord{}, Uncalled: []history.UncalledRecord{}, Showdown: []history.ShowdownRecord{}, Net: map[string]int{}}
	for _, w := range gs.Winners {
		r.record.Result.Pots = append(r.record.Result.Pots, history.PotRecord{Amount: w.Amount, WinnerSeat: w.PlayerIdx, EligibleSeats: w.EligiblePlayers, PotNumber: w.PotNumber})
	}
	for _, u := range gs.Uncalled {
		r.record.Result.Uncalled = append(r.record.Result.Uncalled, history.UncalledRecord{Seat: u.PlayerIdx, Amount: u.Amount})
	}

	for _, seat := range r.record.Seats {
		p := gs.Players[seat.Seat]
		if net := p.Stack - seat.StackStart; net != 0 {
			r.record.Result.Net[fmt.Sprint(seat.Seat)] = net
		}
		if wentToShowdown && (p.Status == game.PlayerActive || p.Status == game.PlayerAllIn) {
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
