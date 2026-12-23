package stats

import (
	"math/rand"
	"slices"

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
		out[s.Seat] = float64(h.Result.Net[s.Seat])
	}
	return out
}

func AIEV(h history.HandRecord) map[int]float64 {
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
		if !inShowdown[seat] && h.Result.Net[seat] != -c {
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
	s := newShowdown(holes, board, pots)
	boards := 0
	forEachRunOut(unseenCards(holes, board), 5-len(board), func(runOut []game.Card) {
		boards++
		s.score(runOut)
	})
	for i := range s.won {
		s.won[i] /= float64(boards)
	}
	return s.won
}

func unseenCards(holes [][]game.Card, board []game.Card) []game.Card {
	seen := slices.Concat(slices.Concat(holes...), board)
	return slices.DeleteFunc(game.FullDeck(), func(c game.Card) bool { return slices.Contains(seen, c) })
}

func forEachRunOut(deck []game.Card, size int, visit func([]game.Card)) {
	switch size {
	case 0:
		visit(nil)
	case 1:
		for i := range deck {
			visit(deck[i : i+1])
		}
	case 2:
		pair := make([]game.Card, 2)
		for i, first := range deck {
			for _, second := range deck[i+1:] {
				pair[0], pair[1] = first, second
				visit(pair)
			}
		}
	default:
		rng := rand.New(rand.NewSource(1))
		for range preflopSamples {
			for k := range size {
				j := k + rng.Intn(len(deck)-k)
				deck[k], deck[j] = deck[j], deck[k]
			}
			visit(deck[:size])
		}
	}
}

type showdown struct {
	pots  []game.Pot
	hands [][7]game.Card
	ranks []int
	best  []int
	won   []float64
}

func newShowdown(holes [][]game.Card, board []game.Card, pots []game.Pot) *showdown {
	n := len(holes)
	s := &showdown{pots: pots, hands: make([][7]game.Card, n), ranks: make([]int, n), best: make([]int, 0, n), won: make([]float64, n)}
	for i, h := range holes {
		copy(s.hands[i][:], h)
		copy(s.hands[i][2:], board)
	}
	return s
}

func (s *showdown) score(runOut []game.Card) {
	for i := range s.hands {
		hand := s.hands[i][:]
		copy(hand[len(hand)-len(runOut):], runOut)
		s.ranks[i] = game.HandRank(hand)
	}
	for _, p := range s.pots {
		s.best = game.BestAmong(p.EligiblePlayers, s.ranks, s.best)
		for _, i := range s.best {
			s.won[i] += float64(p.Amount) / float64(len(s.best))
		}
	}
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
