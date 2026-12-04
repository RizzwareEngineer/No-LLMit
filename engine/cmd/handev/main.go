package main

import (
	"bufio"
	"encoding/json"
	"flag"
	"fmt"
	"io"
	"log"
	"os"
	"sort"
	"strings"

	"github.com/rizzwareengineer/no-LLMit/engine/game"
	"github.com/rizzwareengineer/no-LLMit/engine/history"
	"github.com/rizzwareengineer/no-LLMit/engine/stats"
)

type SeatValue struct {
	HandID       string  `json:"hand_id"`
	Seat         int     `json:"seat"`
	AllInEVNetBB float64 `json:"all_in_ev_net_bb"`
	ShowdownHand *string `json:"showdown_hand"`
}

type Leader struct {
	Name      string  `json:"name"`
	Hands     int     `json:"hands"`
	AIEVBB100 float64 `json:"aiev_bb100"`
	BB100     float64 `json:"bb100"`
}

func main() {
	in := flag.String("in", "", "hand records, one JSON object per line")
	board := flag.Bool("leaderboard", false, "print engine/stats per player instead of per-seat values")
	flag.Parse()
	f, err := os.Open(*in)
	if err != nil {
		log.Fatal(err)
	}
	hands, err := readHands(f)
	f.Close()
	if err != nil {
		log.Fatal(err)
	}
	out := bufio.NewWriter(os.Stdout)
	defer out.Flush()
	enc := json.NewEncoder(out)
	if *board {
		for _, l := range leaderboard(hands) {
			if err := enc.Encode(l); err != nil {
				log.Fatal(err)
			}
		}
		return
	}
	values, err := seatValues(hands)
	if err != nil {
		log.Fatal(err)
	}
	for _, v := range values {
		if err := enc.Encode(v); err != nil {
			log.Fatal(err)
		}
	}
}

func readHands(r io.Reader) ([]history.HandRecord, error) {
	var hands []history.HandRecord
	seen := map[string]bool{}
	scanner := bufio.NewScanner(r)
	scanner.Buffer(nil, 64<<20)
	for line := 1; scanner.Scan(); line++ {
		if strings.TrimSpace(scanner.Text()) == "" {
			continue
		}
		h, err := history.ReadHand(scanner.Bytes())
		if err != nil {
			return nil, fmt.Errorf("line %d: %w", line, err)
		}
		if seen[h.HandID] {
			return nil, fmt.Errorf("line %d: hand %s appears twice", line, h.HandID)
		}
		seen[h.HandID] = true
		hands = append(hands, h)
	}
	return hands, scanner.Err()
}

func leaderboard(hands []history.HandRecord) []Leader {
	stats.WarmAIEV(hands, -1)
	s := stats.Compute(hands)
	out := make([]Leader, 0, len(s.Models))
	for _, m := range s.Models {
		out = append(out, Leader{Name: m.Name, Hands: m.Hands, AIEVBB100: m.AIEVBB100, BB100: m.BB100})
	}
	sort.Slice(out, func(i, j int) bool { return out[i].Name < out[j].Name })
	return out
}

func seatValues(hands []history.HandRecord) ([]SeatValue, error) {
	stats.WarmAIEV(hands, -1)
	var out []SeatValue
	for _, h := range hands {
		names := map[string]int{}
		for _, s := range h.Seats {
			if _, dup := names[s.Name]; dup {
				return nil, fmt.Errorf("hand %s: two seats are named %q", h.HandID, s.Name)
			}
			names[s.Name] = s.Seat
		}
		one := stats.Compute([]history.HandRecord{h})
		if one.Partial {
			return nil, fmt.Errorf("hand %s: engine/stats has no all-in EV for it", h.HandID)
		}
		ev := map[int]float64{}
		for _, m := range one.Models {
			curve := m.CumulativeAIEVBB
			if m.Hands != 1 || len(curve) != 2 {
				return nil, fmt.Errorf("hand %s: engine/stats gave %d hands for %s", h.HandID, m.Hands, m.Name)
			}
			ev[names[m.Name]] = curve[1][1]
		}
		shown := showdownHands(h)
		for _, s := range h.Seats {
			v, ok := ev[s.Seat]
			if !ok {
				return nil, fmt.Errorf("hand %s: engine/stats has no value for seat %d", h.HandID, s.Seat)
			}
			out = append(out, SeatValue{HandID: h.HandID, Seat: s.Seat, AllInEVNetBB: v, ShowdownHand: shown[s.Seat]})
		}
	}
	return out, nil
}

func showdownHands(h history.HandRecord) map[int]*string {
	out := map[int]*string{}
	board, err := cards(h.Board)
	if err != nil || len(board) != 5 {
		return out
	}
	for _, sd := range h.Result.Showdown {
		hole, err := cards(sd.HoleCards)
		if err != nil || len(hole) != 2 {
			continue
		}
		name := HandName(game.EvaluateHand(append(hole, board...)))
		out[sd.Seat] = &name
	}
	return out
}

func cards(ss []string) ([]game.Card, error) {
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

var rankNames = map[game.Rank][2]string{
	game.Two: {"two", "twos"}, game.Three: {"three", "threes"}, game.Four: {"four", "fours"},
	game.Five: {"five", "fives"}, game.Six: {"six", "sixes"}, game.Seven: {"seven", "sevens"},
	game.Eight: {"eight", "eights"}, game.Nine: {"nine", "nines"}, game.Ten: {"ten", "tens"},
	game.Jack: {"jack", "jacks"}, game.Queen: {"queen", "queens"}, game.King: {"king", "kings"},
	game.Ace: {"ace", "aces"},
}

func one(r game.Rank) string  { return rankNames[r][0] }
func many(r game.Rank) string { return rankNames[r][1] }

func HandName(r game.HandResult) string {
	k := r.Kickers
	switch r.HandType {
	case game.RoyalFlush:
		return "royal flush"
	case game.StraightFlush:
		return "straight flush, " + one(k[0]) + " high"
	case game.FourOfAKind:
		return "four of a kind, " + many(k[0])
	case game.FullHouse:
		return "full house, " + many(k[0]) + " full of " + many(k[1])
	case game.Flush:
		return "flush, " + one(k[0]) + " high"
	case game.Straight:
		return "straight, " + one(k[0]) + " high"
	case game.ThreeOfAKind:
		return "three of a kind, " + many(k[0])
	case game.TwoPair:
		return "two pair, " + many(k[0]) + " and " + many(k[1])
	case game.OnePair:
		return "one pair, " + many(k[0])
	}
	return "high card, " + one(k[0])
}
