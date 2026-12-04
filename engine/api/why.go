package api

import (
	"bytes"
	"encoding/json"
	"fmt"
	"maps"
	"slices"
	"time"

	"github.com/rizzwareengineer/no-LLMit/engine/client"
	"github.com/rizzwareengineer/no-LLMit/engine/game"
	"github.com/rizzwareengineer/no-LLMit/engine/history"
)

type WhyDecision struct {
	N           int                   `json:"n"`
	Turn        int                   `json:"turn"`
	Seat        int                   `json:"seat"`
	Player      string                `json:"player"`
	Street      string                `json:"street"`
	Status      string                `json:"status"`
	Fallback    bool                  `json:"fallback"`
	Reason      string                `json:"reason"`
	Action      string                `json:"action"`
	Amount      int                   `json:"amount"`
	Recorded    history.AppliedAction `json:"recorded"`
	AsCall      bool                  `json:"asCall,omitempty"`
	ToCall      int                   `json:"toCall"`
	StackBefore int                   `json:"stackBefore"`
	HoleCards   []string              `json:"holeCards"`
	Featured    bool                  `json:"featured"`
	Thinking    int                   `json:"thinking"`
	Acted       int                   `json:"acted"`
	Applied     int                   `json:"applied"`
}

type WhyHand struct {
	HandID     string            `json:"handId"`
	HandNumber int               `json:"handNumber"`
	StartedAt  time.Time         `json:"startedAt"`
	Table      string            `json:"table"`
	SmallBlind int               `json:"smallBlind"`
	BigBlind   int               `json:"bigBlind"`
	Starting   int               `json:"startingStack,omitempty"`
	Featured   int               `json:"featured"`
	RunOut     bool              `json:"runOutBurns,omitempty"`
	Net        map[string]int    `json:"net"`
	Decisions  []WhyDecision     `json:"decisions"`
	Frames     []json.RawMessage `json:"frames"`
}

type whyCapture struct {
	h      *hub
	table  string
	seen   uint64
	frames []json.RawMessage
}

func (c *whyCapture) publish(msgs ...ServerMessage) int {
	c.h.publish(c.table, nil, nil, msgs...)
	first := len(c.frames)
	for ; c.seen < c.h.seq; c.seen++ {
		f := c.h.ring[(c.seen+1)%uint64(len(c.h.ring))]
		body := bytes.TrimSpace(bytes.TrimPrefix(f.data, []byte("data: ")))
		c.frames = append(c.frames, json.RawMessage(body))
	}
	return first
}

func whyState(gs *game.GameState, shown map[int]game.Action) ServerMessage {
	WarmWinChances(gs)
	p := ConvertGameState(gs)
	for seat, a := range shown {
		if l := gs.Players[seat].LastAction; l != nil && *l == a {
			p.Players[seat].LastAction = game.ActionAllIn.String()
			p.Players[seat].LastAmount = 0
		}
	}
	return ServerMessage{Type: MsgGameState, Payload: p}
}

func whyDeck(rec history.HandRecord) ([]string, bool, error) {
	holes := 2 * len(rec.Seats)
	now := []int{holes + 1, holes + 2, holes + 3, holes + 5, holes + 7}
	old := []int{holes + 1, holes + 3, holes + 5, holes + 7, holes + 9}
	at := func(pos []int) []string {
		var out []string
		for _, p := range pos[:min(len(rec.Board), len(pos))] {
			if p < len(rec.Deck) {
				out = append(out, rec.Deck[p])
			}
		}
		return out
	}
	if len(rec.Board) > 5 {
		return nil, false, fmt.Errorf("the board has %d cards", len(rec.Board))
	}
	if slices.Equal(at(now), rec.Board) {
		return rec.Deck, false, nil
	}
	if len(rec.Board) < 5 || !slices.Equal(at(old), rec.Board) {
		return nil, false, fmt.Errorf("the board %v is not where the deck deals it", rec.Board)
	}
	var rest []string
	for i, c := range rec.Deck[holes:] {
		if !slices.Contains(old, holes+i) {
			rest = append(rest, c)
		}
	}
	deck := slices.Clone(rec.Deck[:holes])
	for p, b := holes, 0; p < len(rec.Deck); p++ {
		if b < len(now) && p == now[b] {
			deck = append(deck, rec.Board[b])
			b++
			continue
		}
		deck = append(deck, rest[0])
		rest = rest[1:]
	}
	return deck, true, nil
}

func whyAction(a history.AppliedAction, idx int) (game.Action, bool) {
	t, ok := ParseActionType(a.Type)
	if a.Type == "BET" {
		t, ok = game.ActionRaise, true
	}
	return game.Action{Type: t, Amount: a.Amount, PlayerIdx: idx}, ok
}

func nobodyCanAnswer(gs *game.GameState, idx int) bool {
	for i, p := range gs.Players {
		if i != idx && p.Status == game.PlayerActive && p.Stack > 0 {
			return false
		}
	}
	return true
}

func whyGame(rec history.HandRecord) (*game.GameState, bool, error) {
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
	deck, runOut, err := whyDeck(rec)
	if err != nil {
		return nil, false, err
	}
	if err := gs.StartHandWithDeck(deck); err != nil {
		return nil, false, fmt.Errorf("the game would not deal: %v", err)
	}
	gs.HandNumber = rec.HandNumber
	for _, s := range rec.Seats {
		p := gs.Players[s.Seat]
		if got := game.CardStrings(p.HoleCards); !slices.Equal(got, s.HoleCards) {
			return nil, false, fmt.Errorf("seat %d was dealt %v, the record says %v", s.Seat, got, s.HoleCards)
		}
		if got := gs.PositionName(s.Seat); got != s.Position {
			return nil, false, fmt.Errorf("seat %d sits %s, the record says %s", s.Seat, got, s.Position)
		}
	}
	for _, b := range rec.Blinds {
		if got := gs.Players[b.Seat].CurrentBet; got != b.Amount {
			return nil, false, fmt.Errorf("seat %d posted %d, the record says %d", b.Seat, got, b.Amount)
		}
	}
	return gs, runOut, nil
}

func checkDecision(gs *game.GameState, p game.Player, idx, turns int, a history.ActionRecord) error {
	switch {
	case a.N != turns:
		return fmt.Errorf("decision %d is numbered %d", turns, a.N)
	case a.Seat != idx:
		return fmt.Errorf("decision %d: the game asks seat %d, the record has seat %d", a.N, idx, a.Seat)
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

func ReplayHand(rec history.HandRecord, featured int) (WhyHand, error) {
	fail := func(format string, args ...any) (WhyHand, error) {
		return WhyHand{}, fmt.Errorf("hand %s: %s", rec.HandID, fmt.Sprintf(format, args...))
	}
	if rec.Schema != history.SchemaV1 && rec.Schema != history.SchemaV2 {
		return fail("record schema %d, not %d or %d", rec.Schema, history.SchemaV1, history.SchemaV2)
	}
	gs, runOut, err := whyGame(rec)
	if err != nil {
		return fail("%v", err)
	}

	table := fmt.Sprintf("why-%d", rec.HandNumber)
	c := &whyCapture{h: newHubFor(1), table: table}
	out := WhyHand{HandID: rec.HandID, HandNumber: rec.HandNumber, StartedAt: rec.StartedAt, Table: table, SmallBlind: rec.Config.SmallBlind, BigBlind: rec.Config.BigBlind, Starting: rec.Config.StartingStack, Featured: featured, RunOut: runOut, Net: rec.Result.Net}
	shown := map[int]game.Action{}
	c.publish(ServerMessage{Type: MsgHandStart}, whyState(gs, shown))

	turns := 0
	for settled := 0; ; {
		if settled < 5 && streetDue(gs) {
			if err := gs.AdvanceStreet(); err != nil {
				return fail("advancing the street: %v", err)
			}
			c.publish(whyState(gs, shown))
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
		thinking := c.publish(ServerMessage{Type: MsgLLMThinking, Payload: LLMThinkingPayload{
			Turn: turns, PlayerIdx: idx, PlayerName: p.Name, BudgetMs: int(client.DefaultTurnBudget.Milliseconds()),
		}})
		act, ok := whyAction(a.Applied, idx)
		if !ok {
			return fail("decision %d: %q is not an action", a.N, a.Applied.Type)
		}
		next, err := gs.TryAction(act)
		asCall := false
		if err != nil && act.Type == game.ActionAllIn && nobodyCanAnswer(gs, idx) {
			next, err = gs.TryAction(game.Action{Type: game.ActionCall, PlayerIdx: idx})
			asCall = true
		}
		if err != nil {
			return fail("decision %d: the game rejects %s %d: %v", a.N, a.Applied.Type, a.Applied.Amount, err)
		}
		applied := appliedAction(next, idx)
		if !asCall && applied != a.Applied {
			return fail("decision %d: the game applied %v, the record says %v", a.N, applied, a.Applied)
		}
		fallback := a.Status != history.StatusOK
		reason := ""
		if !fallback && a.Parsed != nil {
			reason = a.Parsed.Reason
		}
		said := LLMActionPayload{Turn: turns, PlayerIdx: idx, PlayerName: p.Name, Action: applied.Type, Amount: applied.Amount, Reason: reason, Status: a.Status, Retried: a.Retried}
		delete(shown, idx)
		if asCall {
			said.Action, said.Amount = a.Applied.Type, 0
			shown[idx] = *next.Players[idx].LastAction
		}
		acted := c.publish(ServerMessage{Type: MsgLLMAction, Payload: said})
		*gs = *next
		if streetDueAfterAction(gs) {
			if err := gs.AdvanceStreet(); err != nil {
				return fail("advancing the street: %v", err)
			}
		}
		state := c.publish(whyState(gs, shown))
		out.Decisions = append(out.Decisions, WhyDecision{
			N: a.N, Turn: turns, Seat: idx, Player: p.Name, Street: a.Street, Status: a.Status, Fallback: fallback, Reason: reason,
			Action: applied.Type, Amount: applied.Amount, Recorded: a.Applied, AsCall: asCall, ToCall: a.ToCall, StackBefore: a.StackBefore,
			HoleCards: game.CardStrings(p.HoleCards), Featured: a.N == featured, Thinking: thinking, Acted: acted, Applied: state,
		})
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
	if featured != 0 && !slices.ContainsFunc(out.Decisions, func(d WhyDecision) bool { return d.Featured }) {
		return fail("there is no decision %d", featured)
	}
	out.Frames = c.frames
	return out, nil
}
