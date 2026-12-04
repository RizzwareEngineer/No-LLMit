package stats

import (
	"math"
	"slices"
	"strings"
	"sync"

	"github.com/rizzwareengineer/no-LLMit/engine/game"
)

const chanceCacheSize = 512

var (
	chanceMu    sync.Mutex
	chanceCache = map[string][]int{}
)

func CachedWinChances(holes [][]game.Card, board []game.Card) []int {
	if len(holes) == 0 {
		return nil
	}
	chanceMu.Lock()
	defer chanceMu.Unlock()
	if v, ok := chanceCache[chanceKey(holes, board)]; ok {
		return slices.Clone(v)
	}
	return nil
}

func WinChances(holes [][]game.Card, board []game.Card) []int {
	if len(holes) == 0 {
		return nil
	}
	key := chanceKey(holes, board)
	chanceMu.Lock()
	if v, ok := chanceCache[key]; ok {
		chanceMu.Unlock()
		return slices.Clone(v)
	}
	chanceMu.Unlock()
	all := make([]int, len(holes))
	for i := range all {
		all[i] = i
	}
	shares := expectedWinnings(holes, board, []game.Pot{{Amount: 1, EligiblePlayers: all}})
	out := Percents(shares)
	chanceMu.Lock()
	if len(chanceCache) >= chanceCacheSize {
		clear(chanceCache)
	}
	chanceCache[key] = out
	chanceMu.Unlock()
	return slices.Clone(out)
}

func chanceKey(holes [][]game.Card, board []game.Card) string {
	var b strings.Builder
	for _, h := range holes {
		b.WriteString(strings.Join(game.CardStrings(h), ""))
		b.WriteByte('|')
	}
	b.WriteString(strings.Join(game.CardStrings(board), ""))
	return b.String()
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
