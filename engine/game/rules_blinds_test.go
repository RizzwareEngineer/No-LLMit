package game

import (
	"math/rand/v2"
	"reflect"
	"testing"
)

func TestBlindsAndTheButton(t *testing.T) {
	t.Run("the first hand keeps the button where the draw put it", func(t *testing.T) {
		seedDeck(t)
		gs := newTable(1000, 1000, 1000, 1000)
		gs.ButtonIdx = 2
		if err := gs.StartHand(); err != nil {
			t.Fatal(err)
		}
		if gs.ButtonIdx != 2 {
			t.Errorf("button on seat %d, want 2", gs.ButtonIdx)
		}
	})
	t.Run("the button moves one seat left each hand", func(t *testing.T) {
		seedDeck(t)
		gs := newTable(1000, 1000, 1000, 1000)
		var got []int
		for range 5 {
			if err := gs.StartHand(); err != nil {
				t.Fatal(err)
			}
			got = append(got, gs.ButtonIdx)
			foldToOne(t, gs)
		}
		if want := []int{0, 1, 2, 3, 0}; !reflect.DeepEqual(got, want) {
			t.Errorf("buttons %v, want %v", got, want)
		}
	})
	t.Run("the small blind is left of the button and the big blind left of the small blind", func(t *testing.T) {
		gs := dealtTable(t, 1000, 1000, 1000, 1000)
		if got, want := bets(gs), []int{0, 5, 10, 0}; !reflect.DeepEqual(got, want) {
			t.Errorf("blinds posted %v, want %v", got, want)
		}
		if gs.Players[1].Stack != 995 || gs.Players[2].Stack != 990 || gs.SimplifiedPotCalculation() != 15 {
			t.Errorf("stacks %d and %d, pot %d; want 995, 990 and 15", gs.Players[1].Stack, gs.Players[2].Stack, gs.SimplifiedPotCalculation())
		}
	})
	t.Run("the blinds follow the button round the table", func(t *testing.T) {
		seedDeck(t)
		gs := newTable(1000, 1000, 1000, 1000)
		gs.ButtonIdx, gs.HandNumber = 2, 1
		if err := gs.StartHand(); err != nil {
			t.Fatal(err)
		}
		if got, want := bets(gs), []int{5, 10, 0, 0}; gs.ButtonIdx != 3 || !reflect.DeepEqual(got, want) {
			t.Errorf("button %d, blinds %v; want button 3 and %v", gs.ButtonIdx, got, want)
		}
	})
	t.Run("preflop the first player to act is left of the big blind", func(t *testing.T) {
		gs := dealtTable(t, 1000, 1000, 1000, 1000)
		if gs.CurrentPlayerIdx != 3 {
			t.Errorf("player %d acts first, want 3", gs.CurrentPlayerIdx)
		}
	})
	t.Run("three-handed the button acts first preflop", func(t *testing.T) {
		gs := dealtTable(t, 1000, 1000, 1000)
		if gs.CurrentPlayerIdx != 0 {
			t.Errorf("player %d acts first, want the button", gs.CurrentPlayerIdx)
		}
	})
	t.Run("the big blind acts last preflop and may check its option when everyone calls", func(t *testing.T) {
		gs := dealtAndPlayed(t, []int{1000, 1000, 1000, 1000}, callMove, callMove, callMove)
		if gs.CurrentPlayerIdx != 2 || !offers(gs, ActionCheck) || !offers(gs, ActionRaise) {
			t.Errorf("player %d to act with %+v, want the big blind with check and raise", gs.CurrentPlayerIdx, gs.GetValidActions())
		}
	})
	t.Run("heads-up the button posts the small blind and the other seat the big blind", func(t *testing.T) {
		gs := dealtTable(t, 1000, 1000)
		if got, want := bets(gs), []int{5, 10}; !reflect.DeepEqual(got, want) {
			t.Errorf("blinds %v, want %v", got, want)
		}
	})
	t.Run("heads-up the button acts first preflop", func(t *testing.T) {
		gs := dealtTable(t, 1000, 1000)
		if gs.CurrentPlayerIdx != 0 {
			t.Errorf("player %d acts first, want the button", gs.CurrentPlayerIdx)
		}
	})
	t.Run("heads-up the button acts last after the flop", func(t *testing.T) {
		gs := dealtAndPlayed(t, []int{1000, 1000}, callMove, checkMove, streetMove)
		first := gs.CurrentPlayerIdx
		play(t, gs, checkMove)
		if first != 1 || gs.CurrentPlayerIdx != 0 {
			t.Errorf("flop order %d then %d, want 1 then the button", first, gs.CurrentPlayerIdx)
		}
	})
	t.Run("heads-up the button moves to the other seat each hand", func(t *testing.T) {
		seedDeck(t)
		gs := newTable(1000, 1000)
		var got []int
		for range 3 {
			if err := gs.StartHand(); err != nil {
				t.Fatal(err)
			}
			got = append(got, gs.ButtonIdx)
			foldToOne(t, gs)
		}
		if want := []int{0, 1, 0}; !reflect.DeepEqual(got, want) {
			t.Errorf("buttons %v, want %v", got, want)
		}
	})
	t.Run("a busted seat is skipped by the button", func(t *testing.T) {
		seedDeck(t)
		gs := newTable(1000, 1000, 1000, 1000)
		bust(gs, 2)
		gs.ButtonIdx, gs.HandNumber = 1, 1
		if err := gs.StartHand(); err != nil {
			t.Fatal(err)
		}
		if gs.ButtonIdx != 3 {
			t.Errorf("button on seat %d, want 3", gs.ButtonIdx)
		}
	})
	t.Run("a busted seat is skipped by the blinds", func(t *testing.T) {
		seedDeck(t)
		gs := newTable(1000, 1000, 1000, 1000)
		bust(gs, 1)
		if err := gs.StartHand(); err != nil {
			t.Fatal(err)
		}
		if got, want := bets(gs), []int{0, 0, 5, 10}; !reflect.DeepEqual(got, want) {
			t.Errorf("blinds %v, want %v", got, want)
		}
	})
	t.Run("a busted seat is dealt no cards and is never asked to act", func(t *testing.T) {
		seedDeck(t)
		gs := newTable(1000, 1000, 1000, 1000)
		bust(gs, 1)
		if err := gs.StartHand(); err != nil {
			t.Fatal(err)
		}
		if len(gs.Players[1].HoleCards) != 0 || gs.Players[1].Status == PlayerActive {
			t.Fatalf("busted seat holds %v with status %s", gs.Players[1].HoleCards, gs.Players[1].Status)
		}
		if gs.CountActivePlayers() != 3 {
			t.Errorf("%d players in the hand, want the 3 with chips", gs.CountActivePlayers())
		}
		for steps := 0; !gs.IsHandComplete() && steps < 50; steps++ {
			switch {
			case !gs.IsWaitingForAction():
				play(t, gs, streetMove)
			case gs.CurrentPlayerIdx == 1:
				t.Fatal("the busted seat was asked to act")
			case offers(gs, ActionCheck):
				act(t, gs, ActionCheck, 0)
			default:
				act(t, gs, ActionCall, 0)
			}
		}
		if !gs.IsHandComplete() || gs.Players[1].Stack != 0 {
			t.Errorf("hand complete %v, busted seat has %d", gs.IsHandComplete(), gs.Players[1].Stack)
		}
	})
	t.Run("heads-up with a busted third seat the button posts the small blind", func(t *testing.T) {
		seedDeck(t)
		gs := newTable(1000, 1000, 1000)
		bust(gs, 2)
		if err := gs.StartHand(); err != nil {
			t.Fatal(err)
		}
		if got, want := bets(gs), []int{5, 10, 0}; !reflect.DeepEqual(got, want) || gs.CurrentPlayerIdx != 0 {
			t.Errorf("blinds %v and player %d to act, want %v and the button", got, gs.CurrentPlayerIdx, want)
		}
	})
	t.Run("a small blind shorter than the blind posts what it has and is all-in", func(t *testing.T) {
		gs := dealtTable(t, 1000, 3, 1000)
		sb := gs.Players[1]
		if sb.CurrentBet != 3 || sb.Stack != 0 || sb.Status != PlayerAllIn || gs.CurrentBet != 10 {
			t.Errorf("small blind posted %d, has %d, %s; bet to call %d", sb.CurrentBet, sb.Stack, sb.Status, gs.CurrentBet)
		}
	})
	t.Run("a big blind shorter than the blind posts what it has and the bet to call stays the full blind", func(t *testing.T) {
		gs := dealtTable(t, 1000, 1000, 7)
		bb := gs.Players[2]
		if bb.CurrentBet != 7 || bb.Stack != 0 || bb.Status != PlayerAllIn || gs.CurrentBet != 10 || gs.MinRaise != 10 {
			t.Errorf("big blind posted %d, has %d, %s; bet to call %d, raise size %d", bb.CurrentBet, bb.Stack, bb.Status, gs.CurrentBet, gs.MinRaise)
		}
		if want := (ValidAction{Type: ActionCall, MinAmount: 10}); !reflect.DeepEqual(gs.GetValidActions()[1], want) {
			t.Errorf("the button is offered %+v, want %+v", gs.GetValidActions()[1], want)
		}
	})
	t.Run("a hand cannot start with fewer than two seats holding chips", func(t *testing.T) {
		seedDeck(t)
		gs := newTable(1000, 0, 0)
		if err := gs.StartHand(); err == nil || gs.HandNumber != 0 {
			t.Errorf("a hand started with one stack: err %v, hand %d", err, gs.HandNumber)
		}
	})
	t.Run("over many seeded hands with busted seats the button always moves to the nearest seat clockwise with chips", func(t *testing.T) {
		checkButtonAndBlindsOverRandomHands(t, func(t *testing.T, gs *GameState, before []int, oldButton int) {
			n := len(gs.Players)
			for i := 1; i <= n; i++ {
				if s := (oldButton + i) % n; before[s] > 0 {
					if gs.ButtonIdx != s {
						t.Fatalf("hand %d: button went from %d to %d over seat %d with %d chips (stacks %v)", gs.HandNumber, oldButton, gs.ButtonIdx, s, before[s], before)
					}
					return
				}
			}
		})
	})
	t.Run("over many seeded hands with busted seats the blinds are the next seats with chips after the button", func(t *testing.T) {
		checkButtonAndBlindsOverRandomHands(t, func(t *testing.T, gs *GameState, before []int, _ int) {
			n := len(gs.Players)
			next := func(from int) int {
				for i := 1; i <= n; i++ {
					if s := (from + i) % n; before[s] > 0 {
						return s
					}
				}
				return -1
			}
			sb := next(gs.ButtonIdx)
			if next(sb) == gs.ButtonIdx {
				sb = gs.ButtonIdx
			}
			bb := next(sb)
			for s, p := range gs.Players {
				want := 0
				switch s {
				case sb:
					want = min(5, before[s])
				case bb:
					want = min(10, before[s])
				}
				if p.TotalBetThisHand != want {
					t.Fatalf("hand %d: seat %d posted %d, want %d (button %d, stacks %v)", gs.HandNumber, s, p.TotalBetThisHand, want, gs.ButtonIdx, before)
				}
			}
		})
	})
}

func checkButtonAndBlindsOverRandomHands(t *testing.T, check func(t *testing.T, gs *GameState, before []int, oldButton int)) {
	t.Helper()
	seedDeck(t)
	rng := rand.New(rand.NewPCG(24, 11))
	for g := range 40 {
		stacks := make([]int, 3+g%4)
		for i := range stacks {
			stacks[i] = 1 + rng.IntN(60)
		}
		gs := newTable(stacks...)
		for range 30 {
			withChips := 0
			for _, p := range gs.Players {
				if p.Stack > 0 {
					withChips++
				}
			}
			if withChips < 2 || rng.IntN(4) == 0 {
				gs.RebuyBrokePlayers(1 + rng.IntN(60))
			}
			before := make([]int, len(gs.Players))
			for i, p := range gs.Players {
				before[i] = p.Stack
			}
			oldButton := gs.ButtonIdx
			if err := gs.StartHand(); err != nil {
				t.Fatal(err)
			}
			if gs.HandNumber > 1 {
				check(t, gs, before, oldButton)
			}
			for steps := 0; !gs.IsHandComplete(); steps++ {
				if steps > 300 {
					t.Fatal("a hand never ended")
				}
				if !gs.IsWaitingForAction() {
					if err := gs.AdvanceStreet(); err != nil {
						t.Fatal(err)
					}
					continue
				}
				if err := gs.ProcessAction(randomLegalAction(rng, gs)); err != nil {
					t.Fatal(err)
				}
			}
		}
	}
}

func TestNewTable(t *testing.T) {
	gs := NewGame(GameConfig{PlayerNames: []string{"A", "B", "C"}, StartingStack: 500, Stakes: Stakes{SmallBlind: 5, BigBlind: 10}})
	t.Run("a new table numbers its seats from one in the order they sit", func(t *testing.T) {
		for i, p := range gs.Players {
			if want := string(rune('1' + i)); p.ID != want {
				t.Errorf("seat %d has id %q, want %q", i, p.ID, want)
			}
		}
	})
	t.Run("a new table seats every player active with the starting stack", func(t *testing.T) {
		for i, p := range gs.Players {
			if p.Stack != 500 || p.Status != PlayerActive || p.Name != string(rune('A'+i)) {
				t.Errorf("seat %d: %+v", i, p)
			}
		}
	})
	t.Run("a new table has nobody to act before the first hand", func(t *testing.T) {
		if gs.CurrentPlayerIdx != -1 || gs.IsWaitingForAction() || gs.HandNumber != 0 {
			t.Errorf("player %d to act, hand %d", gs.CurrentPlayerIdx, gs.HandNumber)
		}
	})
}
