package game

import (
	"slices"
	"sort"
)

type Pot struct {
	Amount          int
	EligiblePlayers []int
}

type Winner struct {
	PlayerIdx       int
	Amount          int
	HandType        HandType
	HandDesc        string
	EligiblePlayers []int
	PotNumber       int
}

func (gs *GameState) calculatePots() {
	put := make(map[int]int, len(gs.Players))
	var live []int
	for i, p := range gs.Players {
		put[i] = p.TotalBetThisHand
		if p.Status != PlayerFolded {
			live = append(live, i)
		}
	}
	gs.Pots = SplitPots(put, live)
}

func SplitPots(put map[int]int, live []int) []Pot {
	live = slices.Clone(live)
	sort.SliceStable(live, func(i, j int) bool { return put[live[i]] < put[live[j]] })
	pots := []Pot{}
	prev := 0
	for i, seat := range live {
		level := put[seat]
		if level == prev {
			continue
		}
		amount := 0
		for _, c := range put {
			amount += min(c, level) - min(c, prev)
		}
		pots = append(pots, Pot{Amount: amount, EligiblePlayers: slices.Clone(live[i:])})
		prev = level
	}
	for _, c := range put {
		if c > prev && len(pots) > 0 {
			pots[len(pots)-1].Amount += c - prev
		}
	}
	return pots
}

func (gs *GameState) SimplifiedPotCalculation() int {
	total := 0
	for _, p := range gs.Players {
		total += p.TotalBetThisHand
	}
	return total
}

func (gs *GameState) collectBetsIntoPot() {
	for i := range gs.Players {
		gs.Players[i].CurrentBet = 0
	}
}

func (gs *GameState) awardPots(communityCards []Card, evaluateFunc func([]Player, []Card, []int) []int) []Winner {
	var winners []Winner
	amountWon := make(map[int]int)
	displayPotNumber := 0

	for _, pot := range gs.Pots {
		if len(pot.EligiblePlayers) == 0 {
			continue
		}

		if len(pot.EligiblePlayers) == 1 {

			playerIdx := pot.EligiblePlayers[0]
			gs.Players[playerIdx].Stack += pot.Amount
			amountWon[playerIdx] += pot.Amount
			continue
		}

		displayPotNumber++
		potWinners := evaluateFunc(gs.Players, communityCards, pot.EligiblePlayers)
		if len(potWinners) == 0 {
			continue
		}
		n := len(gs.Players)
		sort.Slice(potWinners, func(i, j int) bool {
			return (potWinners[i]-gs.ButtonIdx-1+n)%n < (potWinners[j]-gs.ButtonIdx-1+n)%n
		})

		splitAmount := pot.Amount / len(potWinners)
		remainder := pot.Amount % len(potWinners)
		eligible := make([]int, len(pot.EligiblePlayers))
		copy(eligible, pot.EligiblePlayers)

		for i, winnerIdx := range potWinners {
			amount := splitAmount
			if i == 0 {
				amount += remainder
			}

			gs.Players[winnerIdx].Stack += amount
			amountWon[winnerIdx] += amount

			winners = append(winners, Winner{
				PlayerIdx:       winnerIdx,
				Amount:          amount,
				EligiblePlayers: eligible,
				PotNumber:       displayPotNumber,
			})
		}
	}

	for playerIdx, won := range amountWon {
		contributed := gs.Players[playerIdx].TotalBetThisHand
		profit := won - contributed
		gs.Players[playerIdx].Winnings += profit
	}

	for i := range gs.Players {
		if _, won := amountWon[i]; !won && gs.Players[i].TotalBetThisHand > 0 {
			gs.Players[i].Winnings -= gs.Players[i].TotalBetThisHand
		}
	}

	return winners
}

func (gs *GameState) awardPotToLastPlayer() *Winner {
	lastPlayerIdx := -1
	for i, p := range gs.Players {
		if p.Status == PlayerActive || p.Status == PlayerAllIn {
			if lastPlayerIdx != -1 {
				return nil
			}
			lastPlayerIdx = i
		}
	}

	if lastPlayerIdx == -1 {
		return nil
	}

	covered := gs.Players[lastPlayerIdx].TotalBetThisHand
	won := 0
	for i := range gs.Players {
		p := &gs.Players[i]
		if i == lastPlayerIdx || p.TotalBetThisHand == 0 {
			continue
		}
		lost := min(p.TotalBetThisHand, covered)
		p.Stack += p.TotalBetThisHand - lost
		p.Winnings -= lost
		won += lost
	}

	gs.Players[lastPlayerIdx].Stack += covered + won
	gs.Players[lastPlayerIdx].Winnings += won

	return &Winner{
		PlayerIdx: lastPlayerIdx,
		Amount:    covered + won,
		HandDesc:  "others folded",
	}
}

func (gs *GameState) resetPotsForNewHand() {
	gs.Pots = []Pot{}
	for i := range gs.Players {
		gs.Players[i].TotalBetThisHand = 0
		gs.Players[i].CurrentBet = 0
	}
}
