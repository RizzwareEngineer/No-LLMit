package stats

import (
	"math/rand"
	"runtime"
	"slices"
	"strconv"
	"sync"

	"github.com/rizzwareengineer/no-LLMit/engine/game"
	"github.com/rizzwareengineer/no-LLMit/engine/history"
)

const preflopSamples = 10000

var aievCache sync.Map

var boardAt = map[string]int{"preflop": 0, "flop": 3, "turn": 4}

func needsEV(h history.HandRecord) bool {
	if len(h.Actions) == 0 || len(h.Result.Showdown) < 2 || len(h.Board) != 5 {
		return false
	}
	_, ok := boardAt[h.Actions[len(h.Actions)-1].Street]
	return ok
}

func actualNets(h history.HandRecord) map[int]float64 {
	out := make(map[int]float64, len(h.Seats))
	for _, s := range h.Seats {
		out[s.Seat] = float64(netOf(&h, s.Seat))
	}
	return out
}

func aievNet(h history.HandRecord) (nets map[int]float64, ok bool) {
	if !needsEV(h) {
		return actualNets(h), true
	}
	if v, ok := aievCache.Load(h.HandID); ok {
		return v.(map[int]float64), true
	}
	return actualNets(h), false
}

func WarmAIEV(hands []history.HandRecord, limit int) (warmed []int, remaining int) {
	for i, h := range hands {
		if !needsEV(h) {
			continue
		}
		if _, ok := aievCache.Load(h.HandID); ok {
			continue
		}
		if limit >= 0 && len(warmed) >= limit {
			remaining++
			continue
		}
		warmed = append(warmed, i)
	}
	var wg sync.WaitGroup
	sem := make(chan struct{}, max(1, runtime.NumCPU()/2))
	for _, i := range warmed {
		wg.Add(1)
		sem <- struct{}{}
		go func(h history.HandRecord) {
			defer func() { <-sem; wg.Done() }()
			computeAIEV(h)
		}(hands[i])
	}
	wg.Wait()
	return warmed, remaining
}

func computeAIEV(h history.HandRecord) map[int]float64 {
	out := actualNets(h)
	defer aievCache.Store(h.HandID, out)
	if !needsEV(h) {
		return out
	}
	known := boardAt[h.Actions[len(h.Actions)-1].Street]

	contrib := contributions(h)
	inShowdown := map[int]bool{}
	for _, sd := range h.Result.Showdown {
		inShowdown[sd.Seat] = true
	}
	for seat, c := range contrib {
		if !inShowdown[seat] && netOf(&h, seat) != -c {
			return out
		}
	}

	var holes [][]game.Card
	var seats []int
	for _, sd := range h.Result.Showdown {
		cards, err := parseCards(sd.HoleCards)
		if err != nil || len(cards) != 2 {
			return out
		}
		holes = append(holes, cards)
		seats = append(seats, sd.Seat)
	}
	board, err := parseCards(h.Board[:known])
	if err != nil {
		return out
	}

	pots := game.SplitPots(contrib, seats)
	for _, p := range pots {
		for k, seat := range p.EligiblePlayers {
			p.EligiblePlayers[k] = slices.Index(seats, seat)
		}
	}
	won := expectedWinnings(holes, board, pots)
	for i, seat := range seats {
		out[seat] = won[i] - float64(contrib[seat])
	}
	return out
}

func contributions(h history.HandRecord) map[int]int {
	total, street := make(map[int]int, len(h.Seats)), make(map[int]int, len(h.Seats))
	for _, b := range h.Blinds {
		street[b.Seat] = b.Amount
	}
	cur := "preflop"
	for _, a := range h.Actions {
		if a.Street != cur {
			for seat, c := range street {
				total[seat] += c
			}
			clear(street)
			cur = a.Street
		}
		switch a.Applied.Type {
		case "CALL":
			street[a.Seat] += a.Applied.Amount
		case "BET", "RAISE", "ALL_IN":
			street[a.Seat] = a.Applied.Amount
		}
	}
	for seat, c := range street {
		total[seat] += c
	}
	return total
}

func expectedWinnings(holes [][]game.Card, board []game.Card, pots []game.Pot) []float64 {
	used := map[game.Card]bool{}
	for _, c := range board {
		used[c] = true
	}
	for _, h := range holes {
		for _, c := range h {
			used[c] = true
		}
	}
	var deck []game.Card
	for s := game.Hearts; s <= game.Spades; s++ {
		for r := game.Two; r <= game.Ace; r++ {
			if c := (game.Card{Rank: r, Suit: s}); !used[c] {
				deck = append(deck, c)
			}
		}
	}

	won := make([]float64, len(holes))
	runs := 0
	score := func(full []game.Card) {
		runs++
		results := make([]game.HandResult, len(holes))
		for i, h := range holes {
			results[i] = game.EvaluateHand(append(append([]game.Card{}, h...), full...))
		}
		for _, p := range pots {
			var best []int
			for _, i := range p.EligiblePlayers {
				if len(best) == 0 {
					best = []int{i}
				} else if c := game.CompareHands(results[i], results[best[0]]); c > 0 {
					best = []int{i}
				} else if c == 0 {
					best = append(best, i)
				}
			}
			for _, i := range best {
				won[i] += float64(p.Amount) / float64(len(best))
			}
		}
	}

	need := 5 - len(board)
	switch need {
	case 0:
		score(board)
	case 1:
		for _, c := range deck {
			score(append(append([]game.Card{}, board...), c))
		}
	case 2:
		for i := range deck {
			for j := i + 1; j < len(deck); j++ {
				score(append(append([]game.Card{}, board...), deck[i], deck[j]))
			}
		}
	default:
		rng := rand.New(rand.NewSource(1))
		for n := 0; n < preflopSamples; n++ {
			for k := 0; k < need; k++ {
				j := k + rng.Intn(len(deck)-k)
				deck[k], deck[j] = deck[j], deck[k]
			}
			score(append(append([]game.Card{}, board...), deck[:need]...))
		}
	}
	for i := range won {
		won[i] /= float64(runs)
	}
	return won
}

func parseCards(ss []string) ([]game.Card, error) {
	out := make([]game.Card, 0, len(ss))
	for _, s := range ss {
		c, err := game.ParseCard(s)
		if err != nil {
			return nil, err
		}
		out = append(out, c)
	}
	return out, nil
}

func netOf(h *history.HandRecord, seat int) int {
	return h.Result.Net[strconv.Itoa(seat)]
}
