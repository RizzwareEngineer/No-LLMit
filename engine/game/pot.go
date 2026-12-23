package game

import (
	"maps"
	"slices"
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
	slices.SortStableFunc(live, func(a, b int) int { return put[a] - put[b] })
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

func (gs *GameState) PotTotal() int {
	total := 0
	for _, p := range gs.Players {
		total += p.TotalBetThisHand
	}
	return total
}

func (gs *GameState) clearStreetBets() {
	for i := range gs.Players {
		gs.Players[i].CurrentBet = 0
	}
}

func (gs *GameState) awardPots(ranks []int) []Winner {
	var winners []Winner
	for _, u := range gs.Uncalled {
		gs.Players[u.PlayerIdx].Stack += u.Amount
	}

	potNumber := 0
	for _, pot := range gs.Pots {
		potWinners := BestAmong(pot.EligiblePlayers, ranks, nil)
		if len(potWinners) == 0 {
			continue
		}
		potNumber++

		fromButton := func(seat int) int { return (seat - gs.ButtonIdx - 1 + len(gs.Players)) % len(gs.Players) }
		slices.SortFunc(potWinners, func(a, b int) int { return fromButton(a) - fromButton(b) })

		share := pot.Amount / len(potWinners)
		oddChips := pot.Amount % len(potWinners)

		for i, winnerIdx := range potWinners {
			amount := share
			if i < oddChips {
				amount++
			}

			gs.Players[winnerIdx].Stack += amount

			winners = append(winners, Winner{
				PlayerIdx:       winnerIdx,
				Amount:          amount,
				EligiblePlayers: pot.EligiblePlayers,
				PotNumber:       potNumber,
			})
		}
	}

	return winners
}
