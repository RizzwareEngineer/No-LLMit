package api

import (
	"fmt"
	"math/rand/v2"
	"reflect"
	"testing"

	"github.com/rizzwareengineer/no-LLMit/engine/game"
)

const (
	streamRuleHandAndStreet = "the hand number and street are the engine's"
	streamRulePot           = "the pot is every chip put in this hand, bets still out included"
	streamRuleBoard         = "the board is the engine's, card for card"
	streamRuleSeats         = "each seat's id, name, stack, bet and status are the engine's"
	streamRuleHoleCards     = "each seat's hole cards are the engine's, card for card"
	streamRuleTurnAndButton = "the player to act and the button are the engine's, and only the button seat is marked as it"
	streamRulePositions     = "each seat's position is the engine's position name"
	streamRuleLastAction    = "each seat's last action is the engine's applied action, named BET when it opened the betting"
	streamRuleActed         = "a seat is shown as having acted only when its last action was on the current street"
	streamRuleWinnings      = "each seat's winnings are the engine's"
	streamRuleWinners       = "the winners are the engine's: seat, amount, hand, eligible seats and pot"
	streamRuleStakes        = "the stakes are the engine's"
	streamRuleBlindsNotActs = "no seat is shown as having acted when the hand is dealt, the blinds included"
	streamRuleHandNet       = "each seat's hand net is shown only once the hand ends and is its stack less what it started the hand with, adding up to zero"
)

var streamRules = []string{
	streamRuleHandAndStreet, streamRulePot, streamRuleBoard, streamRuleSeats, streamRuleHoleCards,
	streamRuleTurnAndButton, streamRulePositions, streamRuleLastAction, streamRuleActed,
	streamRuleWinnings, streamRuleWinners, streamRuleStakes, streamRuleBlindsNotActs, streamRuleHandNet,
}

type streamCheck struct {
	failures map[string]string
	where    string
	compared int
	start    []int
}

func (c *streamCheck) fail(rule, format string, args ...any) {
	if _, ok := c.failures[rule]; !ok {
		c.failures[rule] = c.where + ": " + fmt.Sprintf(format, args...)
	}
}

func TestStreamedStateIsTheEngineAfterEveryAction(t *testing.T) {
	check := &streamCheck{failures: map[string]string{}}
	rng := rand.New(rand.NewPCG(7, 29))
	for g := range 30 {
		names := []string{"A", "B", "C", "D", "E", "F"}[:2+g%5]
		gs := game.NewGame(game.GameConfig{PlayerNames: names, StartingStack: 1000, Stakes: game.Stakes{SmallBlind: 5, BigBlind: 10}, Seed: 7})
		for i := range gs.Players {
			gs.Players[i].Stack = 1 + rng.IntN(300)
		}
		for h := range 20 {
			check.where = fmt.Sprintf("game %d hand %d", g, h)
			gs.RebuyBrokePlayers(1 + rng.IntN(300))
			if err := gs.StartHand(); err != nil {
				t.Fatal(err)
			}
			check.start = make([]int, len(gs.Players))
			for i, p := range gs.Players {
				check.start[i] = p.Stack + p.TotalBetThisHand
			}
			for i, p := range ConvertGameState(gs).Players {
				if p.Acted {
					check.fail(streamRuleBlindsNotActs, "seat %d is shown as having acted before anyone acted", i)
				}
			}
			compareStream(gs, check)
			for steps := 0; !gs.IsHandComplete(); steps++ {
				if steps > 300 {
					t.Fatalf("%s never ended", check.where)
				}
				if !gs.IsWaitingForAction() {
					if err := gs.AdvanceStreet(); err != nil {
						t.Fatal(err)
					}
				} else {
					valid := gs.GetValidActions()
					va := valid[rng.IntN(len(valid))]
					amount := va.MinAmount
					if va.MaxAmount > va.MinAmount {
						amount += rng.IntN(va.MaxAmount - va.MinAmount + 1)
					}
					if err := gs.ProcessAction(game.Action{Type: va.Type, Amount: amount, PlayerIdx: gs.CurrentPlayerIdx}); err != nil {
						t.Fatal(err)
					}
				}
				compareStream(gs, check)
			}
		}
	}
	if check.compared < 5000 {
		t.Fatalf("only %d states compared", check.compared)
	}
	for _, rule := range streamRules {
		t.Run(rule, func(t *testing.T) {
			if f, ok := check.failures[rule]; ok {
				t.Error(f)
			}
		})
	}
}

func compareStream(gs *game.GameState, c *streamCheck) {
	c.compared++
	s := ConvertGameState(gs)
	if s.HandNumber != gs.HandNumber || s.Street != gs.Street.String() {
		c.fail(streamRuleHandAndStreet, "streamed hand %d %s, engine %d %s", s.HandNumber, s.Street, gs.HandNumber, gs.Street)
	}
	put := 0
	for _, p := range gs.Players {
		put += p.TotalBetThisHand
	}
	if s.Pot != put {
		c.fail(streamRulePot, "streamed pot %d, chips put in %d", s.Pot, put)
	}
	if !reflect.DeepEqual(s.CommunityCards, game.CardStrings(gs.CommunityCards)) {
		c.fail(streamRuleBoard, "streamed board %v, engine %v", s.CommunityCards, gs.CommunityCards)
	}
	if s.CurrentPlayerIdx != gs.CurrentPlayerIdx || s.ButtonIdx != gs.ButtonIdx {
		c.fail(streamRuleTurnAndButton, "streamed turn %d button %d, engine %d %d", s.CurrentPlayerIdx, s.ButtonIdx, gs.CurrentPlayerIdx, gs.ButtonIdx)
	}
	if s.Stakes != (StakesPayload{SmallBlind: gs.Stakes.SmallBlind, BigBlind: gs.Stakes.BigBlind}) {
		c.fail(streamRuleStakes, "streamed stakes %+v", s.Stakes)
	}
	if len(s.Players) != len(gs.Players) {
		c.fail(streamRuleSeats, "%d seats streamed, %d at the table", len(s.Players), len(gs.Players))
		return
	}
	nets := 0
	for i, p := range gs.Players {
		got := s.Players[i]
		if got.ID != p.ID || got.Name != p.Name || got.Stack != p.Stack || got.CurrentBet != p.CurrentBet || got.Status != p.Status.String() {
			c.fail(streamRuleSeats, "seat %d streamed %+v, engine %+v", i, got, p)
		}
		if !reflect.DeepEqual(got.HoleCards, game.CardStrings(p.HoleCards)) {
			c.fail(streamRuleHoleCards, "seat %d streamed %v, engine %v", i, got.HoleCards, p.HoleCards)
		}
		if got.IsButton != (i == gs.ButtonIdx) {
			c.fail(streamRuleTurnAndButton, "seat %d marked button %v with the button on %d", i, got.IsButton, gs.ButtonIdx)
		}
		if got.Position != gs.PositionName(i) {
			c.fail(streamRulePositions, "seat %d streamed %s, engine %s", i, got.Position, gs.PositionName(i))
		}
		wantName, wantAmount, wantActed := "", 0, false
		if a := p.LastAction; a != nil {
			wantName, wantAmount, wantActed = a.Type.String(), a.Amount, a.Street == gs.Street
			if a.Bet {
				wantName = "BET"
			}
		}
		if got.LastAction != wantName || got.LastAmount != wantAmount {
			c.fail(streamRuleLastAction, "seat %d streamed %s %d, engine %s %d", i, got.LastAction, got.LastAmount, wantName, wantAmount)
		}
		if got.Acted != wantActed {
			c.fail(streamRuleActed, "seat %d streamed acted %v on the %s", i, got.Acted, gs.Street)
		}
		if got.Winnings != p.Winnings {
			c.fail(streamRuleWinnings, "seat %d streamed winnings %d, engine %d", i, got.Winnings, p.Winnings)
		}
		if gs.IsHandComplete() != (got.HandNet != nil) {
			c.fail(streamRuleHandNet, "seat %d streamed hand net %v with the hand complete %v", i, got.HandNet, gs.IsHandComplete())
		} else if got.HandNet != nil {
			nets += *got.HandNet
			if want := p.Stack - c.start[i]; *got.HandNet != want {
				c.fail(streamRuleHandNet, "seat %d streamed hand net %d, its stack moved by %d", i, *got.HandNet, want)
			}
		}
	}
	if nets != 0 {
		c.fail(streamRuleHandNet, "hand nets add up to %d", nets)
	}
	if len(s.Winners) != len(gs.Winners) {
		c.fail(streamRuleWinners, "%d winners streamed, engine %d", len(s.Winners), len(gs.Winners))
		return
	}
	for i, w := range gs.Winners {
		want := WinnerPayload{PlayerIdx: w.PlayerIdx, Amount: w.Amount, HandType: w.HandType.String(), HandDesc: w.HandDesc, EligiblePlayers: w.EligiblePlayers, PotNumber: w.PotNumber}
		if !reflect.DeepEqual(s.Winners[i], want) {
			c.fail(streamRuleWinners, "winner %d streamed %+v, engine %+v", i, s.Winners[i], want)
		}
	}
}
