package game

import (
	"math/rand/v2"
	"reflect"
	"slices"
	"testing"
)

func newTable(stacks ...int) *GameState {
	names := []string{"A", "B", "C", "D", "E", "F"}[:len(stacks)]
	gs := NewGame(GameConfig{PlayerNames: names, StartingStack: 1000, Stakes: Stakes{SmallBlind: 5, BigBlind: 10}})
	for i, s := range stacks {
		gs.Players[i].Stack = s
	}
	gs.ButtonIdx = 0
	return gs
}

func act(t *testing.T, gs *GameState, typ ActionType, amt int) {
	t.Helper()
	if err := gs.ProcessAction(Action{Type: typ, Amount: amt, PlayerIdx: gs.CurrentPlayerIdx}); err != nil {
		t.Fatalf("action %v %d by %d: %v", typ, amt, gs.CurrentPlayerIdx, err)
	}
}

func offers(gs *GameState, typ ActionType) bool {
	for _, va := range gs.GetValidActions() {
		if va.Type == typ {
			return true
		}
	}
	return false
}

func TestShortAllInDoesNotReopenRaising(t *testing.T) {
	gs := newTable(1000, 1000, 150)
	if err := gs.StartHand(); err != nil {
		t.Fatal(err)
	}
	act(t, gs, ActionRaise, 100)
	act(t, gs, ActionCall, 0)
	act(t, gs, ActionAllIn, 0)
	if gs.CurrentPlayerIdx != 0 {
		t.Fatalf("expected A to act, got %d", gs.CurrentPlayerIdx)
	}
	if offers(gs, ActionRaise) || offers(gs, ActionAllIn) {
		t.Errorf("A already acted and faces an incomplete raise; got %+v", gs.GetValidActions())
	}
	if !offers(gs, ActionCall) || !offers(gs, ActionFold) {
		t.Errorf("A must still be able to call or fold; got %+v", gs.GetValidActions())
	}
	if err := gs.ProcessAction(Action{Type: ActionRaise, Amount: 400, PlayerIdx: 0}); err == nil {
		t.Error("engine accepted a re-raise after an incomplete all-in raise")
	}
	if err := gs.ProcessAction(Action{Type: ActionAllIn, PlayerIdx: 0}); err == nil {
		t.Error("engine accepted an all-in re-raise after an incomplete all-in raise")
	}
	act(t, gs, ActionCall, 0)
	if gs.CurrentPlayerIdx != 1 || offers(gs, ActionRaise) {
		t.Errorf("B also acted before the short all-in; current=%d actions=%+v", gs.CurrentPlayerIdx, gs.GetValidActions())
	}
	act(t, gs, ActionCall, 0)
	if !gs.NeedToAdvanceStreet() {
		t.Fatal("round should be complete")
	}
	gs.AdvanceStreet()
	if gs.CurrentPlayerIdx >= 0 && !offers(gs, ActionCheck) {
		t.Errorf("a new street reopens betting; got %+v", gs.GetValidActions())
	}
}

func TestShortAllInLetsUnactedPlayersRaise(t *testing.T) {
	gs := newTable(140, 1000, 1000, 1000)
	if err := gs.StartHand(); err != nil {
		t.Fatal(err)
	}
	act(t, gs, ActionRaise, 100)
	act(t, gs, ActionAllIn, 0)
	if gs.CurrentPlayerIdx != 1 || !offers(gs, ActionRaise) {
		t.Errorf("B has not acted yet and may raise; current=%d actions=%+v", gs.CurrentPlayerIdx, gs.GetValidActions())
	}
	act(t, gs, ActionRaise, 400)
	act(t, gs, ActionFold, 0)
	if gs.CurrentPlayerIdx != 3 || !offers(gs, ActionRaise) {
		t.Errorf("a full raise reopens raising for D; current=%d actions=%+v", gs.CurrentPlayerIdx, gs.GetValidActions())
	}
}

func TestThreeWaySidePots(t *testing.T) {
	gs := newTable(1000, 1000, 1000, 1000, 1000, 1000)
	put := []int{100, 250, 400, 400, 300, 20}
	status := []PlayerStatus{PlayerAllIn, PlayerAllIn, PlayerActive, PlayerActive, PlayerFolded, PlayerFolded}
	for i := range gs.Players {
		gs.Players[i].TotalBetThisHand, gs.Players[i].Status = put[i], status[i]
	}
	gs.calculatePots()
	want := []Pot{{520, []int{0, 1, 2, 3}}, {600, []int{1, 2, 3}}, {350, []int{2, 3}}}
	if !reflect.DeepEqual(gs.Pots, want) {
		t.Errorf("pots = %+v, want %+v", gs.Pots, want)
	}
}

func TestFoldedExcessGoesToSidePot(t *testing.T) {
	gs := newTable(1000, 1000, 50)
	gs.StartHand()
	for i := range gs.Players {
		gs.Players[i].CurrentBet = 0
	}
	gs.Players[0].TotalBetThisHand, gs.Players[0].Status = 200, PlayerActive
	gs.Players[1].TotalBetThisHand, gs.Players[1].Status = 200, PlayerFolded
	gs.Players[2].TotalBetThisHand, gs.Players[2].Status, gs.Players[2].Stack = 50, PlayerAllIn, 0
	gs.calculatePots()
	if len(gs.Pots) != 2 || gs.Pots[0].Amount != 150 || gs.Pots[1].Amount != 300 {
		t.Fatalf("want main 150 and side 300, got %+v", gs.Pots)
	}
	if len(gs.Pots[1].EligiblePlayers) != 1 || gs.Pots[1].EligiblePlayers[0] != 0 {
		t.Errorf("side pot belongs to A only, got %+v", gs.Pots[1])
	}

	before := gs.Players[0].Stack + gs.Players[2].Stack
	gs.awardPots(nil, func(_ []Player, _ []Card, eligible []int) []int { return []int{2} })
	if gs.Players[2].Stack != 150 {
		t.Errorf("C should collect 150, has %d", gs.Players[2].Stack)
	}
	if got := gs.Players[0].Stack + gs.Players[2].Stack - before; got != 450 {
		t.Errorf("all 450 chips should be awarded, got %d", got)
	}
}

func TestOddChipGoesLeftOfButton(t *testing.T) {
	gs := newTable(1000, 1000, 1000)
	gs.ButtonIdx = 0
	gs.Pots = []Pot{{Amount: 21, EligiblePlayers: []int{0, 1, 2}}}
	gs.awardPots(nil, func(_ []Player, _ []Card, _ []int) []int { return []int{0, 2} })
	if gs.Players[2].Stack != 1011 || gs.Players[0].Stack != 1010 {
		t.Errorf("want seat 2 +11 and seat 0 +10, got %d and %d", gs.Players[2].Stack-1000, gs.Players[0].Stack-1000)
	}
}

func hand(s ...string) []Card {
	var cs []Card
	for _, x := range s {
		c, err := ParseCard(x)
		if err != nil {
			panic(err)
		}
		cs = append(cs, c)
	}
	return cs
}

func TestEvaluatorEdgeCases(t *testing.T) {
	cases := []struct {
		name string
		a, b []string
		want int
	}{
		{"wheel is a straight: beats trips", []string{"Ah", "2c", "3d", "4s", "5h", "9c", "Jd"}, []string{"Kh", "Kc", "Ks", "4d", "7h", "9d", "2d"}, 1},
		{"wheel loses to 6-high straight", []string{"Ah", "2c", "3d", "4s", "5h", "Kc", "Kd"}, []string{"2c", "3d", "4s", "5h", "6d", "Kc", "Kd"}, -1},
		{"flush beats straight", []string{"2h", "7h", "9h", "Jh", "Kh", "Qc", "Td"}, []string{"9c", "Td", "Jc", "Qd", "Ks", "2c", "3c"}, 1},
		{"AAA KKK 2 is aces full of kings", []string{"Ah", "Ac", "Ad", "Kh", "Kc", "Kd", "2s"}, []string{"Ah", "Ac", "Ad", "Qh", "Qc", "Qd", "2s"}, 1},
		{"three pair uses best kicker", []string{"Ah", "Ac", "Kd", "Kh", "Qc", "Qd", "2s"}, []string{"Ah", "Ac", "Kd", "Kh", "Jc", "Jd", "2s"}, 1},
		{"steel wheel loses to 6-high straight flush", []string{"Ah", "2h", "3h", "4h", "5h", "Kc", "Kd"}, []string{"2h", "3h", "4h", "5h", "6h", "Kc", "Kd"}, -1},
		{"board plays: split", []string{"2c", "3d", "Ah", "Kh", "Qh", "Jh", "Th"}, []string{"4c", "5d", "Ah", "Kh", "Qh", "Jh", "Th"}, 0},
		{"pair kicker", []string{"Ah", "Ac", "Kd", "7h", "5c", "3d", "2s"}, []string{"Ah", "Ac", "Qd", "7h", "5c", "3d", "2s"}, 1},
		{"quads kicker", []string{"9h", "9c", "9d", "9s", "Ac", "3d", "2s"}, []string{"9h", "9c", "9d", "9s", "Kc", "3d", "2s"}, 1},
	}
	for _, c := range cases {
		if got := CompareHands(EvaluateHand(hand(c.a...)), EvaluateHand(hand(c.b...))); got != c.want {
			t.Errorf("%s: got %d want %d", c.name, got, c.want)
		}
	}
}

func TestBBOptionAndCheckAround(t *testing.T) {
	gs := newTable(1000, 1000, 1000)
	gs.StartHand()
	act(t, gs, ActionCall, 0)
	act(t, gs, ActionCall, 0)
	if gs.CurrentPlayerIdx != 2 {
		t.Fatalf("BB should get the option, current=%d", gs.CurrentPlayerIdx)
	}
	act(t, gs, ActionCheck, 0)
	if !gs.NeedToAdvanceStreet() {
		t.Fatal("round should be complete")
	}
	gs.AdvanceStreet()
	if gs.CurrentPlayerIdx != 1 {
		t.Fatalf("SB acts first postflop, got %d", gs.CurrentPlayerIdx)
	}
	act(t, gs, ActionCheck, 0)
	act(t, gs, ActionCheck, 0)
	act(t, gs, ActionCheck, 0)
	if !gs.NeedToAdvanceStreet() {
		t.Fatal("check-around should end the round")
	}
}

func TestShortCallBecomesAllInAndRunsOut(t *testing.T) {
	gs := newTable(1000, 1000, 60)
	gs.StartHand()
	act(t, gs, ActionRaise, 200)
	act(t, gs, ActionFold, 0)
	act(t, gs, ActionCall, 0)
	if gs.Players[2].Status != PlayerAllIn || gs.Players[2].TotalBetThisHand != 60 {
		t.Fatalf("short call: status %v total %d", gs.Players[2].Status, gs.Players[2].TotalBetThisHand)
	}
	if !gs.NeedToAdvanceStreet() {
		t.Fatal("round should be complete")
	}
	before := gs.Players[0].Stack + gs.Players[1].Stack + gs.Players[2].Stack + gs.SimplifiedPotCalculation()
	for _, board := range []int{3, 4, 5} {
		gs.AdvanceStreet()
		if gs.IsHandComplete() || gs.IsWaitingForAction() || !gs.NeedToAdvanceStreet() || len(gs.CommunityCards) != board {
			t.Fatalf("run-out street %d: complete=%v, player %d to act, board %d", board, gs.IsHandComplete(), gs.CurrentPlayerIdx, len(gs.CommunityCards))
		}
	}
	gs.AdvanceStreet()
	after := gs.Players[0].Stack + gs.Players[1].Stack + gs.Players[2].Stack
	if !gs.IsHandComplete() || before != after || len(gs.CommunityCards) != 5 {
		t.Fatalf("run-out: complete=%v chips %d -> %d board %d", gs.IsHandComplete(), before, after, len(gs.CommunityCards))
	}
}

func TestRaiseNeedsAnOpponentWhoCanRespond(t *testing.T) {
	type step struct {
		typ ActionType
		amt int
	}
	cases := []struct {
		name   string
		stacks []int
		play   []step
		want   []ActionType
	}{
		{"covered by a lone all-in: fold or call all-in", []int{1000, 1000, 150},
			[]step{{ActionAllIn, 0}, {ActionFold, 0}}, []ActionType{ActionFold, ActionAllIn}},
		{"lone all-in opponent the actor covers: fold or call, no raise", []int{1000, 1000, 300},
			[]step{{ActionRaise, 100}, {ActionFold, 0}, {ActionAllIn, 0}}, []ActionType{ActionFold, ActionCall}},
		{"one all-in and one active opponent: raising stays open", []int{1000, 1000, 300},
			[]step{{ActionRaise, 100}, {ActionCall, 0}, {ActionAllIn, 0}}, []ActionType{ActionFold, ActionCall, ActionRaise, ActionAllIn}},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			gs := newTable(c.stacks...)
			if err := gs.StartHand(); err != nil {
				t.Fatal(err)
			}
			for _, s := range c.play {
				act(t, gs, s.typ, s.amt)
			}
			var got []ActionType
			for _, va := range gs.GetValidActions() {
				got = append(got, va.Type)
			}
			if !reflect.DeepEqual(got, c.want) {
				t.Errorf("player %d is offered %v, want %v", gs.CurrentPlayerIdx, got, c.want)
			}
			for _, typ := range []ActionType{ActionRaise, ActionAllIn} {
				a := Action{Type: typ, Amount: gs.CurrentBet + gs.MinRaise, PlayerIdx: gs.CurrentPlayerIdx}
				if _, err := gs.TryAction(a); !slices.Contains(c.want, typ) && err == nil {
					t.Errorf("the engine accepts %v, which it does not offer", typ)
				}
			}
		})
	}
}

func TestCumulativeShortAllInsReopenRaising(t *testing.T) {
	gs := newTable(200, 1000, 1000, 1000, 150)
	if err := gs.StartHand(); err != nil {
		t.Fatal(err)
	}
	act(t, gs, ActionRaise, 100)
	act(t, gs, ActionAllIn, 0)
	if d := gs.Players[3]; !d.RaiseClosed {
		t.Fatal("D faces 50 more after one short all-in: raising should be closed")
	}
	act(t, gs, ActionAllIn, 0)
	act(t, gs, ActionFold, 0)
	act(t, gs, ActionCall, 0)
	if gs.CurrentPlayerIdx != 3 {
		t.Fatalf("expected D to act, got %d", gs.CurrentPlayerIdx)
	}
	var raise *ValidAction
	for _, va := range gs.GetValidActions() {
		if va.Type == ActionRaise {
			raise = &va
		}
	}
	if raise == nil || raise.MinAmount != 290 || raise.MaxAmount != 1000 {
		t.Fatalf("D should be offered a raise from 290 to 1000; got %+v", gs.GetValidActions())
	}
	if _, err := gs.TryAction(Action{Type: ActionRaise, Amount: 289, PlayerIdx: 3}); err == nil {
		t.Error("engine accepted a re-raise below the minimum")
	}
	if _, err := gs.TryAction(Action{Type: ActionRaise, Amount: 400, PlayerIdx: 3}); err != nil {
		t.Errorf("engine refused D's re-raise to 400: %v", err)
	}
}

func TestLoneStackWithNothingToCallIsNotAsked(t *testing.T) {
	total := func(gs *GameState) (n int) {
		for _, p := range gs.Players {
			n += p.Stack
		}
		return n
	}
	t.Run("a short shove folded round to the big blind", func(t *testing.T) {
		gs := newTable(1000, 1000, 1000, 7)
		if err := gs.StartHand(); err != nil {
			t.Fatal(err)
		}
		act(t, gs, ActionAllIn, 0)
		act(t, gs, ActionFold, 0)
		act(t, gs, ActionFold, 0)
		if gs.IsWaitingForAction() || !gs.NeedToAdvanceStreet() {
			t.Fatalf("the big blind has nothing to call and nobody to bet into, yet player %d is offered %+v", gs.CurrentPlayerIdx, gs.GetValidActions())
		}
		for gs.NeedToAdvanceStreet() {
			gs.AdvanceStreet()
		}
		c, d := gs.Players[2].Stack, gs.Players[3].Stack
		if !gs.IsHandComplete() || d > 19 || c+d != 1012 || total(gs) != 3007 {
			t.Errorf("complete=%v, D has %d (at most 19), big blind %d (1012 between them), %d chips in all (3007)", gs.IsHandComplete(), d, c, total(gs))
		}
	})
	t.Run("a free fold leaves one stack against an all-in", func(t *testing.T) {
		gs := newTable(1000, 1000, 30)
		if err := gs.StartHand(); err != nil {
			t.Fatal(err)
		}
		act(t, gs, ActionRaise, 100)
		act(t, gs, ActionCall, 0)
		act(t, gs, ActionCall, 0)
		gs.AdvanceStreet()
		act(t, gs, ActionFold, 0)
		if gs.IsWaitingForAction() || !gs.NeedToAdvanceStreet() {
			t.Fatalf("A is the only player with chips and owes nothing, yet player %d is offered %+v", gs.CurrentPlayerIdx, gs.GetValidActions())
		}
		for gs.NeedToAdvanceStreet() {
			gs.AdvanceStreet()
		}
		a, c := gs.Players[0].Stack, gs.Players[2].Stack
		if !gs.IsHandComplete() || c > 90 || a < 1040 || total(gs) != 2030 {
			t.Errorf("complete=%v, C has %d (at most 90), A %d (at least 1040), %d chips in all (2030)", gs.IsHandComplete(), c, a, total(gs))
		}
	})
	t.Run("a big blind all-in for less than the small blind's post", func(t *testing.T) {
		gs := newTable(1000, 1000, 3, 1000)
		if err := gs.StartHand(); err != nil {
			t.Fatal(err)
		}
		act(t, gs, ActionFold, 0)
		act(t, gs, ActionFold, 0)
		if gs.IsWaitingForAction() || !gs.NeedToAdvanceStreet() {
			t.Fatalf("the small blind has more in than the all-in big blind, yet player %d is offered %+v", gs.CurrentPlayerIdx, gs.GetValidActions())
		}
		for gs.NeedToAdvanceStreet() {
			gs.AdvanceStreet()
		}
		if b, c := gs.Players[1].Stack, gs.Players[2].Stack; !gs.IsHandComplete() || c > 6 || b+c != 1003 || total(gs) != 3003 {
			t.Errorf("complete=%v, C has %d (at most 6), small blind %d (1003 between them), %d chips in all (3003)", gs.IsHandComplete(), c, b, total(gs))
		}
	})
	t.Run("a big blind all-in for more than the small blind's post is still called or folded", func(t *testing.T) {
		gs := newTable(1000, 1000, 8, 1000)
		if err := gs.StartHand(); err != nil {
			t.Fatal(err)
		}
		act(t, gs, ActionFold, 0)
		act(t, gs, ActionFold, 0)
		if gs.CurrentPlayerIdx != 1 || !offers(gs, ActionCall) || !offers(gs, ActionFold) || offers(gs, ActionRaise) {
			t.Errorf("the small blind has 5 in against 8 and must call or fold; player %d is offered %+v", gs.CurrentPlayerIdx, gs.GetValidActions())
		}
	})
	t.Run("heads-up, a blind posted all-in", func(t *testing.T) {
		gs := newTable(1000, 3)
		if err := gs.StartHand(); err != nil {
			t.Fatal(err)
		}
		if gs.Players[0].CurrentBet != 5 || gs.Players[1].CurrentBet != 3 {
			t.Fatalf("blinds: button posted %d (5), seat 1 posted %d (3)", gs.Players[0].CurrentBet, gs.Players[1].CurrentBet)
		}
		if gs.IsWaitingForAction() || !gs.NeedToAdvanceStreet() {
			t.Fatalf("nothing can be decided, yet player %d is offered %+v", gs.CurrentPlayerIdx, gs.GetValidActions())
		}
		for gs.NeedToAdvanceStreet() {
			gs.AdvanceStreet()
		}
		if short := gs.Players[1].Stack; !gs.IsHandComplete() || short > 6 || total(gs) != 1003 {
			t.Errorf("complete=%v, the short stack has %d (at most 6), %d chips in all (1003)", gs.IsHandComplete(), short, total(gs))
		}
	})
	t.Run("heads-up, the button posts the small blind and acts first preflop only", func(t *testing.T) {
		gs := newTable(1000, 1000)
		if err := gs.StartHand(); err != nil {
			t.Fatal(err)
		}
		if gs.Players[0].CurrentBet != 5 || gs.CurrentPlayerIdx != 0 {
			t.Fatalf("button posted %d (5), player %d acts first (0)", gs.Players[0].CurrentBet, gs.CurrentPlayerIdx)
		}
		act(t, gs, ActionCall, 0)
		act(t, gs, ActionCheck, 0)
		gs.AdvanceStreet()
		if gs.CurrentPlayerIdx != 1 {
			t.Errorf("on the flop player %d acts first (1, the big blind)", gs.CurrentPlayerIdx)
		}
	})
	t.Run("a stack that still owes a call is asked", func(t *testing.T) {
		gs := newTable(1000, 1000, 300)
		if err := gs.StartHand(); err != nil {
			t.Fatal(err)
		}
		act(t, gs, ActionRaise, 100)
		act(t, gs, ActionFold, 0)
		act(t, gs, ActionAllIn, 0)
		if gs.CurrentPlayerIdx != 0 || !offers(gs, ActionCall) || !offers(gs, ActionFold) {
			t.Errorf("A owes 200 and must be asked; player %d is offered %+v", gs.CurrentPlayerIdx, gs.GetValidActions())
		}
	})
}

func TestUncontestedWinnerAmountIsThePot(t *testing.T) {
	gs := newTable(1000, 1000, 1000, 1000)
	if err := gs.StartHand(); err != nil {
		t.Fatal(err)
	}
	act(t, gs, ActionRaise, 30)
	for range 3 {
		act(t, gs, ActionFold, 0)
	}
	for gs.NeedToAdvanceStreet() {
		gs.AdvanceStreet()
	}
	if len(gs.Winners) != 1 || gs.Winners[0].PlayerIdx != 3 || gs.Winners[0].Amount != 45 {
		t.Fatalf("winners %+v, want D paid the 45 pot", gs.Winners)
	}
	if gs.Players[3].Stack != 1015 || gs.Players[3].Winnings != 15 {
		t.Errorf("D has %d, winnings %d; want 1015 and 15", gs.Players[3].Stack, gs.Players[3].Winnings)
	}
}

func TestPositionNames(t *testing.T) {
	want := map[int][]string{
		2: {"BTN", "BB"},
		3: {"BTN", "SB", "BB"},
		4: {"BTN", "SB", "BB", "CO"},
		5: {"BTN", "SB", "BB", "UTG", "CO"},
		6: {"BTN", "SB", "BB", "UTG", "MP", "CO"},
		7: {"BTN", "SB", "BB", "UTG", "MP", "HJ", "CO"},
		8: {"BTN", "SB", "BB", "UTG", "UTG+1", "MP", "HJ", "CO"},
		9: {"BTN", "SB", "BB", "UTG", "UTG+1", "MP", "MP+1", "HJ", "CO"},
	}
	for n, names := range want {
		gs := NewGame(GameConfig{PlayerNames: make([]string, n), StartingStack: 1000, Stakes: Stakes{SmallBlind: 5, BigBlind: 10}})
		gs.ButtonIdx = n - 1
		for d, name := range names {
			if got := gs.PositionName((n - 1 + d) % n); got != name {
				t.Errorf("%d seats, %d from the button: %s, want %s", n, d, got, name)
			}
		}
	}
}

func TestRaiseOverTheStackIsRefused(t *testing.T) {
	gs := newTable(1000, 1000, 1000)
	if err := gs.StartHand(); err != nil {
		t.Fatal(err)
	}
	i := gs.CurrentPlayerIdx
	stack := gs.Players[i].Stack
	if _, err := gs.TryAction(Action{Type: ActionRaise, Amount: stack + gs.Players[i].CurrentBet + 500, PlayerIdx: i}); err == nil {
		t.Fatal("a raise past the stack was accepted")
	}
	if gs.Players[i].Stack != stack {
		t.Fatalf("stack %d, want %d", gs.Players[i].Stack, stack)
	}
}

func TestTryActionPlaysOnACopy(t *testing.T) {
	gs := newTable(1000, 1000, 1000)
	if err := gs.StartHand(); err != nil {
		t.Fatal(err)
	}
	act(t, gs, ActionCall, 0)
	before, played := *gs, *gs
	before.Players, before.LLMActionsThisHand = slices.Clone(gs.Players), slices.Clone(gs.LLMActionsThisHand)
	played.Players, played.LLMActionsThisHand = slices.Clone(gs.Players), slices.Clone(gs.LLMActionsThisHand)
	act(t, &played, ActionRaise, 40)

	next, err := gs.TryAction(Action{Type: ActionRaise, Amount: 40, PlayerIdx: gs.CurrentPlayerIdx})
	if err != nil {
		t.Fatal(err)
	}
	if !reflect.DeepEqual(*gs, before) {
		t.Errorf("TryAction changed the game")
	}
	if !reflect.DeepEqual(*next, played) {
		t.Errorf("TryAction's copy differs from ProcessAction's game")
	}
	if _, err := gs.TryAction(Action{Type: ActionCheck, PlayerIdx: gs.CurrentPlayerIdx}); err == nil {
		t.Error("a check facing a bet was accepted")
	}
}

func TestRandomPlayKeepsEveryChip(t *testing.T) {
	seedDeck(t)
	rng := rand.New(rand.NewPCG(1, 2))
	for game := range 60 {
		n := 2 + game%5
		stacks := make([]int, n)
		for i := range stacks {
			stacks[i] = 1 + rng.IntN(400)
		}
		gs := newTable(stacks...)
		chips := 0
		for _, s := range stacks {
			chips += s
		}
		for hand := range 50 {
			for _, i := range gs.RebuyBrokePlayers(1 + rng.IntN(400)) {
				chips += gs.Players[i].Stack
			}
			if err := gs.StartHand(); err != nil {
				t.Fatal(err)
			}
			for step := 0; !gs.IsHandComplete(); step++ {
				if step > 500 {
					t.Fatalf("game %d hand %d never ends", game, hand)
				}
				if !gs.IsWaitingForAction() {
					if err := gs.AdvanceStreet(); err != nil {
						t.Fatal(err)
					}
					continue
				}
				valid := gs.GetValidActions()
				if len(valid) == 0 {
					t.Fatalf("game %d hand %d: player %d is asked but offered nothing", game, hand, gs.CurrentPlayerIdx)
				}
				va := valid[rng.IntN(len(valid))]
				amount := va.MinAmount
				if va.MaxAmount > va.MinAmount {
					amount += rng.IntN(va.MaxAmount - va.MinAmount + 1)
				}
				if err := gs.ProcessAction(Action{Type: va.Type, Amount: amount, PlayerIdx: gs.CurrentPlayerIdx}); err != nil {
					t.Fatalf("game %d hand %d: offered %v %d was refused: %v", game, hand, va.Type, amount, err)
				}
			}
			total, winnings := 0, 0
			for _, p := range gs.Players {
				if p.Stack < 0 {
					t.Fatalf("game %d hand %d: %s has %d", game, hand, p.Name, p.Stack)
				}
				total += p.Stack
				winnings += p.Winnings
			}
			if total != chips || winnings != 0 {
				t.Fatalf("game %d hand %d: %d chips on the table (want %d), winnings add up to %d (want 0)", game, hand, total, chips, winnings)
			}
		}
	}
}
