package stats

import (
	"math"
	"slices"

	"github.com/rizzwareengineer/no-LLMit/engine/game"
)

func WinChances(holes [][]game.Card, board []game.Card) []int {
	if len(holes) == 0 {
		return nil
	}
	all := make([]int, len(holes))
	for i := range all {
		all[i] = i
	}
	return Percents(expectedWinnings(holes, board, []game.Pot{{Amount: 1, EligiblePlayers: all}}))
}

func Percents(shares []float64) []int {
	out := make([]int, len(shares))
	total := 0.0
	for _, s := range shares {
		total += max(s, 0)
	}
	if total <= 0 {
		return out
	}
	rest := make([]float64, len(shares))
	sum := 0
	for i, s := range shares {
		exact := 100 * max(s, 0) / total
		out[i] = int(math.Floor(exact))
		if exact > 0 && out[i] == 0 {
			out[i] = 1
		}
		rest[i] = exact - float64(out[i])
		sum += out[i]
	}
	order := make([]int, len(shares))
	for i := range order {
		order[i] = i
	}
	slices.SortStableFunc(order, func(a, b int) int {
		switch {
		case rest[a] > rest[b]:
			return -1
		case rest[a] < rest[b]:
			return 1
		}
		return 0
	})
	for k := 0; sum < 100; k = (k + 1) % len(order) {
		out[order[k]]++
		sum++
	}
	for sum > 100 {
		big := 0
		for i := range out {
			if out[i] > out[big] {
				big = i
			}
		}
		out[big]--
		sum--
	}
	return out
}
