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

func AIEV(h history.HandRecord) map[string]float64 {
	if !needsEV(h) {
		return nil
	}
	return seatKeys(workAIEV(h))
}

func seatKeys(nets map[int]float64) map[string]float64 {
	out := make(map[string]float64, len(nets))
	for seat, v := range nets {
		out[strconv.Itoa(seat)] = v
	}
	return out
}

func seatNets(stored map[string]float64) map[int]float64 {
	out := make(map[int]float64, len(stored))
	for k, v := range stored {
		if seat, err := strconv.Atoi(k); err == nil {
			out[seat] = v
		}
	}
	return out
}

func WarmAIEV(hands []history.HandRecord, limit int) (warmed []int, remaining int) {
	for i, h := range hands {
		if !needsEV(h) {
			continue
		}
		if h.AIEV != nil {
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
		go func(h *history.HandRecord) {
			defer func() { <-sem; wg.Done() }()
			h.AIEV = seatKeys(workAIEV(*h))
		}(&hands[i])
	}
	wg.Wait()
	return warmed, remaining
}

func workAIEV(h history.HandRecord) map[int]float64 {
	out := actualNets(h)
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

	pots, uncalled := game.SplitPots(contrib, seats)
	for _, p := range pots {
		for k, seat := range p.EligiblePlayers {
			p.EligiblePlayers[k] = slices.Index(seats, seat)
		}
	}
	won := expectedWinnings(holes, board, pots)
	for i, seat := range seats {
		out[seat] = won[i] - float64(contrib[seat])
	}
	for _, u := range uncalled {
		out[u.PlayerIdx] += float64(u.Amount)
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
	ranks := make([]int, len(holes))
	best := make([]int, 0, len(holes))
	cards := make([][7]game.Card, len(holes))
	for i, h := range holes {
		copy(cards[i][:], h)
		copy(cards[i][2:], board)
	}
	known := 2 + len(board)
	runs := 0
	score := func(extra ...game.Card) {
		runs++
		for i := range holes {
			copy(cards[i][known:], extra)
			ranks[i] = game.HandRank(cards[i][:])
		}
		for _, p := range pots {
			best = best[:0]
			for _, i := range p.EligiblePlayers {
				if len(best) == 0 || ranks[i] > ranks[best[0]] {
					best = append(best[:0], i)
				} else if ranks[i] == ranks[best[0]] {
					best = append(best, i)
				}
			}
			for _, i := range best {
				won[i] += float64(p.Amount) / float64(len(best))
			}
		}
	}

	need := 5 - len(board)
	var two [2]game.Card
	switch need {
	case 0:
		score()
	case 1:
		for _, c := range deck {
			two[0] = c
			score(two[:1]...)
		}
	case 2:
		for i := range deck {
			for j := i + 1; j < len(deck); j++ {
				two[0], two[1] = deck[i], deck[j]
				score(two[:]...)
			}
		}
	default:
		rng := rand.New(rand.NewSource(1))
		for n := 0; n < preflopSamples; n++ {
			for k := 0; k < need; k++ {
				j := k + rng.Intn(len(deck)-k)
				deck[k], deck[j] = deck[j], deck[k]
			}
			score(deck[:need]...)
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
