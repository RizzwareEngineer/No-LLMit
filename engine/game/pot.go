package game

import (
	"maps"
	"slices"
	"sort"
)

type Pot struct {
	Amount          int
	EligiblePlayers []int
}

type Uncalled struct {
	PlayerIdx int
	Amount    int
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
	gs.Pots, gs.Uncalled = SplitPots(put, live)
}

func SplitPots(put map[int]int, live []int) ([]Pot, []Uncalled) {
	live = slices.Clone(live)
	sort.SliceStable(live, func(i, j int) bool { return put[live[i]] < put[live[j]] })
	top := live[len(live)-1]
	matched := 0
	for seat, c := range put {
		if seat != top {
			matched = max(matched, c)
		}
	}
	var uncalled []Uncalled
	if put[top] > matched {
		uncalled = []Uncalled{{PlayerIdx: top, Amount: put[top] - matched}}
		put = maps.Clone(put)
		put[top] = matched
	}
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
	return pots, uncalled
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
	for _, u := range gs.Uncalled {
		gs.Players[u.PlayerIdx].Stack += u.Amount
		amountWon[u.PlayerIdx] += u.Amount
	}

	potNumber := 0
	for _, pot := range gs.Pots {
		if len(pot.EligiblePlayers) == 0 {
			continue
		}
		potNumber++

		potWinners := slices.Clone(pot.EligiblePlayers)
		if len(potWinners) > 1 {
			potWinners = evaluateFunc(gs.Players, communityCards, pot.EligiblePlayers)
		}
		if len(potWinners) == 0 {
			continue
		}
		n := len(gs.Players)
		sort.Slice(potWinners, func(i, j int) bool {
			return (potWinners[i]-gs.ButtonIdx-1+n)%n < (potWinners[j]-gs.ButtonIdx-1+n)%n
		})

		share := pot.Amount / len(potWinners)
		oddChips := pot.Amount % len(potWinners)
		eligible := slices.Clone(pot.EligiblePlayers)

		for i, winnerIdx := range potWinners {
			amount := share
			if i < oddChips {
				amount++
			}

			gs.Players[winnerIdx].Stack += amount
			amountWon[winnerIdx] += amount

			winners = append(winners, Winner{
				PlayerIdx:       winnerIdx,
				Amount:          amount,
				EligiblePlayers: eligible,
				PotNumber:       potNumber,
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
	matched := 0
	for i, p := range gs.Players {
		if i != lastPlayerIdx {
			matched = max(matched, min(p.TotalBetThisHand, covered))
		}
	}
	pot := matched
	for i := range gs.Players {
		p := &gs.Players[i]
		returned := covered - matched
		if i != lastPlayerIdx {
			lost := min(p.TotalBetThisHand, covered)
			returned = p.TotalBetThisHand - lost
			p.Winnings -= lost
			pot += lost
		}
		if returned > 0 {
			p.Stack += returned
			gs.Uncalled = append(gs.Uncalled, Uncalled{PlayerIdx: i, Amount: returned})
		}
	}

	winner := &gs.Players[lastPlayerIdx]
	winner.Stack += pot
	winner.Winnings += pot - matched
	eligible := []int{lastPlayerIdx}

	return &Winner{
		PlayerIdx:       lastPlayerIdx,
		Amount:          pot,
		HandDesc:        "others folded",
		EligiblePlayers: eligible,
		PotNumber:       1,
	}
}

func (gs *GameState) resetPotsForNewHand() {
	gs.Pots = []Pot{}
	gs.Uncalled = nil
	for i := range gs.Players {
		gs.Players[i].TotalBetThisHand = 0
		gs.Players[i].CurrentBet = 0
	}
}
