package game

import (
	"fmt"
	"math/rand/v2"
	"reflect"
	"testing"
)

const (
	ruleChipsConserved      = "chips are conserved after every action and every hand, rebuys added"
	ruleNoNegativeStack     = "no stack is ever negative"
	rulePotIsContributions  = "the pot equals the sum of every seat's contributions and the side pots add up to it"
	ruleBetWithinHandTotal  = "a seat's bet on the street is never more than it put in this hand"
	ruleListedAccepted      = "every listed action is accepted at its smallest, largest and a random amount"
	ruleUnlistedRefused     = "every unlisted action is refused unless it plays exactly as a listed one"
	ruleRaiseBounds         = "a raise one chip under the minimum or one chip over the stack is refused"
	ruleOnlyTheSeatToAct    = "no seat but the one whose turn it is may act"
	ruleAskedSeatCanAct     = "the seat asked to act is active, holds chips and may fold"
	ruleRefusalLeavesTable  = "trying an action never changes the table"
	ruleHandEnds            = "every hand ends within a bounded number of actions"
	ruleWinningsZeroSum     = "the winnings of all seats add up to zero after every hand"
	ruleCardsUnique         = "no card is dealt twice"
	ruleBoardMatchesStreet  = "the board holds no cards preflop, three on the flop, four on the turn and five on the river"
	ruleCoverage            = "the seeded hands reach showdowns, side pots, split pots, short all-ins, run-outs and busted seats"
	maxActionsPerHand       = 200
	invariantGames          = 70
	invariantHandsPerGame   = 25
	invariantMaxStartStack  = 400
	invariantMinCoverageHit = 20
)

var invariantRules = []string{
	ruleChipsConserved, ruleNoNegativeStack, rulePotIsContributions, ruleBetWithinHandTotal,
	ruleListedAccepted, ruleUnlistedRefused, ruleRaiseBounds, ruleOnlyTheSeatToAct,
	ruleAskedSeatCanAct, ruleRefusalLeavesTable, ruleHandEnds, ruleWinningsZeroSum,
	ruleCardsUnique, ruleBoardMatchesStreet, ruleCoverage,
}

type invariantRun struct {
	failures map[string]string
	where    string
	seen     map[string]int
}

func (r *invariantRun) fail(rule, format string, args ...any) {
	if _, ok := r.failures[rule]; !ok {
		r.failures[rule] = r.where + ": " + fmt.Sprintf(format, args...)
	}
}

func TestInvariantsOverSeededRandomHands(t *testing.T) {
	seedDeck(t)
	run := &invariantRun{failures: map[string]string{}, seen: map[string]int{}}
	rng := rand.New(rand.NewPCG(2026, 1129))
	for g := range invariantGames {
		stacks := make([]int, 2+g%5)
		for i := range stacks {
			stacks[i] = 1 + rng.IntN(invariantMaxStartStack)
		}
		gs := newTable(stacks...)
		chips := stacksTotal(gs)
		for h := range invariantHandsPerGame {
			run.where = fmt.Sprintf("game %d hand %d", g, h)
			withChips := 0
			for _, p := range gs.Players {
				if p.Stack > 0 {
					withChips++
				}
			}
			if withChips < 2 || rng.IntN(3) > 0 {
				for _, i := range gs.RebuyBrokePlayers(1 + rng.IntN(invariantMaxStartStack)) {
					chips += gs.Players[i].Stack
				}
			}
			if err := gs.StartHand(); err != nil {
				t.Fatal(err)
			}
			for _, p := range gs.Players {
				if p.Stack == 0 && p.TotalBetThisHand == 0 {
					run.seen["busted seat"]++
				}
			}
			playCheckedHand(rng, gs, chips, run)
		}
	}
	for _, need := range []string{"showdown", "side pots", "split pot", "short all-in", "run-out", "busted seat", "heads-up"} {
		if run.seen[need] < invariantMinCoverageHit {
			run.fail(ruleCoverage, "only %d hands with a %s, want at least %d (seen %v)", run.seen[need], need, invariantMinCoverageHit, run.seen)
		}
	}
	for _, rule := range invariantRules {
		t.Run(rule, func(t *testing.T) {
			if f, ok := run.failures[rule]; ok {
				t.Error(f)
			}
		})
	}
}

func playCheckedHand(rng *rand.Rand, gs *GameState, chips int, run *invariantRun) {
	checkTable(gs, chips, run)
	withChips := 0
	for _, p := range gs.Players {
		if p.Stack+p.TotalBetThisHand > 0 {
			withChips++
		}
	}
	if withChips == 2 {
		run.seen["heads-up"]++
	}
	shortAllIn, runOut := false, false
	for actions := 0; !gs.IsHandComplete(); {
		if !gs.IsWaitingForAction() {
			if gs.CountActivePlayers() > 1 && gs.Street < StreetRiver {
				runOut = runOut || gs.CountActiveNonAllInPlayers() <= 1
			}
			if gs.Street == StreetRiver && gs.CountActivePlayers() > 1 {
				gs.calculatePots()
				if len(gs.Pots) > 1 {
					run.seen["side pots"]++
				}
			}
			if err := gs.AdvanceStreet(); err != nil {
				run.fail(ruleHandEnds, "advance: %v", err)
				return
			}
			checkTable(gs, chips, run)
			continue
		}
		if actions++; actions > maxActionsPerHand {
			run.fail(ruleHandEnds, "still running after %d actions on the %s", maxActionsPerHand, gs.Street)
			return
		}
		checkDecision(rng, gs, run)
		if err := gs.ProcessAction(randomLegalAction(rng, gs)); err != nil {
			run.fail(ruleListedAccepted, "a listed action was refused: %v", err)
			return
		}
		for _, p := range gs.Players {
			shortAllIn = shortAllIn || p.RaiseClosed
		}
		checkTable(gs, chips, run)
	}
	if shortAllIn {
		run.seen["short all-in"]++
	}
	if runOut {
		run.seen["run-out"]++
	}
	if len(gs.CommunityCards) == 5 && len(gs.Winners) > 0 && gs.Winners[0].HandDesc != "others folded" {
		run.seen["showdown"]++
		pots := map[int]int{}
		for _, w := range gs.Winners {
			pots[w.PotNumber]++
		}
		for _, n := range pots {
			if n > 1 {
				run.seen["split pot"]++
				break
			}
		}
	}
	winnings := 0
	for _, p := range gs.Players {
		winnings += p.Winnings
	}
	if winnings != 0 {
		run.fail(ruleWinningsZeroSum, "winnings add up to %d", winnings)
	}
}

func checkTable(gs *GameState, chips int, run *invariantRun) {
	if gs.IsHandComplete() {
		if got := stacksTotal(gs); got != chips {
			run.fail(ruleChipsConserved, "%d chips in the stacks after the hand, want %d", got, chips)
		}
	} else if got := chipsInPlay(gs); got != chips {
		run.fail(ruleChipsConserved, "%d chips in stacks and bets, want %d", got, chips)
	}
	put, live, sum := map[int]int{}, []int{}, 0
	for i, p := range gs.Players {
		if p.Stack < 0 {
			run.fail(ruleNoNegativeStack, "seat %d has %d", i, p.Stack)
		}
		if p.CurrentBet > p.TotalBetThisHand {
			run.fail(ruleBetWithinHandTotal, "seat %d bet %d but put in %d", i, p.CurrentBet, p.TotalBetThisHand)
		}
		put[i] = p.TotalBetThisHand
		sum += p.TotalBetThisHand
		if p.Status != PlayerFolded {
			live = append(live, i)
		}
	}
	if gs.SimplifiedPotCalculation() != sum {
		run.fail(rulePotIsContributions, "pot %d, contributions %d", gs.SimplifiedPotCalculation(), sum)
	}
	if !gs.IsHandComplete() && len(live) > 0 {
		inPots := 0
		for _, pot := range SplitPots(put, live) {
			inPots += pot.Amount
		}
		if inPots != sum {
			run.fail(rulePotIsContributions, "side pots hold %d of %d", inPots, sum)
		}
	}
	dealt := map[Card]bool{}
	all := append([]Card{}, gs.CommunityCards...)
	for _, p := range gs.Players {
		all = append(all, p.HoleCards...)
	}
	for _, c := range all {
		if dealt[c] {
			run.fail(ruleCardsUnique, "%s dealt twice", c)
		}
		dealt[c] = true
	}
	boardSize := map[Street]int{StreetPreflop: 0, StreetFlop: 3, StreetTurn: 4, StreetRiver: 5}
	if want, ok := boardSize[gs.Street]; ok && len(gs.CommunityCards) != want {
		run.fail(ruleBoardMatchesStreet, "%d cards on the %s", len(gs.CommunityCards), gs.Street)
	}
}

type tableOutcome struct {
	players          []Player
	currentBet       int
	minRaise         int
	currentPlayerIdx int
}

func outcomeOf(gs *GameState) tableOutcome {
	return tableOutcome{gs.Players, gs.CurrentBet, gs.MinRaise, gs.CurrentPlayerIdx}
}

func checkDecision(rng *rand.Rand, gs *GameState, run *invariantRun) {
	idx := gs.CurrentPlayerIdx
	me := gs.Players[idx]
	valid := gs.GetValidActions()
	if me.Status != PlayerActive || me.Stack <= 0 || len(valid) == 0 || valid[0].Type != ActionFold {
		run.fail(ruleAskedSeatCanAct, "seat %d (%s, %d chips) is asked and offered %+v", idx, me.Status, me.Stack, valid)
		return
	}
	before := cloneGame(gs)
	try := func(typ ActionType, amount int) (*GameState, error) {
		return gs.TryAction(Action{Type: typ, Amount: amount, PlayerIdx: idx})
	}
	for _, va := range valid {
		amounts := []int{va.MinAmount}
		if va.Type == ActionRaise {
			amounts = append(amounts, va.MaxAmount, va.MinAmount+rng.IntN(va.MaxAmount-va.MinAmount+1))
			if _, err := try(ActionRaise, va.MinAmount-1); err == nil {
				run.fail(ruleRaiseBounds, "a raise to %d under the minimum %d was accepted", va.MinAmount-1, va.MinAmount)
			}
			if _, err := try(ActionRaise, va.MaxAmount+1); err == nil {
				run.fail(ruleRaiseBounds, "a raise to %d over the stack's %d was accepted", va.MaxAmount+1, va.MaxAmount)
			}
		}
		for _, a := range amounts {
			if _, err := try(va.Type, a); err != nil {
				run.fail(ruleListedAccepted, "listed %v %d was refused: %v", va.Type, a, err)
			}
		}
	}
	all := me.Stack + me.CurrentBet
	candidates := []int{0, 1, gs.CurrentBet, gs.CurrentBet + gs.MinRaise - 1, gs.CurrentBet + gs.MinRaise, all - 1, all, all + 1}
	for typ := ActionFold; typ <= ActionAllIn+1; typ++ {
		for _, amount := range candidates {
			next, err := try(typ, amount)
			if err != nil || listedAs(valid, typ, amount) {
				continue
			}
			if !playsAsListed(gs, valid, amount, outcomeOf(next)) {
				run.fail(ruleUnlistedRefused, "seat %d: unlisted action type %d for %d was accepted (offered %+v)", idx, typ, amount, valid)
			}
		}
	}
	for other := range gs.Players {
		if other == idx {
			continue
		}
		if _, err := gs.TryAction(Action{Type: ActionFold, PlayerIdx: other}); err == nil {
			run.fail(ruleOnlyTheSeatToAct, "seat %d folded on seat %d's turn", other, idx)
		}
	}
	if !reflect.DeepEqual(gs, before) {
		run.fail(ruleRefusalLeavesTable, "trying actions changed the table")
	}
}

func listedAs(valid []ValidAction, typ ActionType, amount int) bool {
	for _, va := range valid {
		if va.Type != typ {
			continue
		}
		if typ != ActionRaise || (amount >= va.MinAmount && amount <= va.MaxAmount) {
			return true
		}
	}
	return false
}

func playsAsListed(gs *GameState, valid []ValidAction, amount int, got tableOutcome) bool {
	for _, va := range valid {
		a := va.MinAmount
		if va.Type == ActionRaise {
			if amount < va.MinAmount || amount > va.MaxAmount {
				continue
			}
			a = amount
		}
		next, err := gs.TryAction(Action{Type: va.Type, Amount: a, PlayerIdx: gs.CurrentPlayerIdx})
		if err == nil && reflect.DeepEqual(outcomeOf(next), got) {
			return true
		}
	}
	return false
}
