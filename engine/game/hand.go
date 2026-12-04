package game

import (
	"math/bits"
	"sort"
)

type HandType int

const (
	HighCard HandType = iota
	OnePair
	TwoPair
	ThreeOfAKind
	Straight
	Flush
	FullHouse
	FourOfAKind
	StraightFlush
	RoyalFlush
)

func (ht HandType) String() string {
	return []string{
		"High Card",
		"One Pair",
		"Two Pair",
		"Three of a Kind",
		"Straight",
		"Flush",
		"Full House",
		"Four of a Kind",
		"Straight Flush",
		"Royal Flush",
	}[ht]
}

type HandResult struct {
	HandType HandType
	HandRank int
	Kickers  []Rank
}

const (
	baseOnePair       = 100000000
	baseTwoPair       = 200000000
	baseThreeOfAKind  = 300000000
	baseStraight      = 400000000
	baseFlush         = 500000000
	baseFullHouse     = 600000000
	baseFourOfAKind   = 700000000
	baseStraightFlush = 800000000
	baseRoyalFlush    = 900000000
)

func straightHigh(mask uint16) int {
	for hi := 14; hi >= 6; hi-- {
		if run := uint16(0x1f) << (hi - 4); mask&run == run {
			return hi
		}
	}
	if wheel := uint16(1<<14 | 1<<2 | 1<<3 | 1<<4 | 1<<5); mask&wheel == wheel {
		return 5
	}
	return 0
}

func topRanks(mask uint16, n int, out *[5]int) {
	for k := 0; k < n; k++ {
		hi := 15 - bits.LeadingZeros16(mask)
		out[k] = hi
		mask &^= 1 << hi
	}
}

func highest(mask uint16) int {
	if mask == 0 {
		return 0
	}
	return 15 - bits.LeadingZeros16(mask)
}

func HandRank(cards []Card) int {
	var counts [15]int
	var suits [4]uint16
	var all uint16
	for _, c := range cards {
		counts[c.Rank]++
		suits[c.Suit] |= 1 << c.Rank
		all |= 1 << c.Rank
	}
	flush := uint16(0)
	for _, m := range suits {
		if bits.OnesCount16(m) >= 5 {
			flush = m
		}
	}
	if flush != 0 {
		if hi := straightHigh(flush); hi == 14 {
			return baseRoyalFlush + hi
		} else if hi != 0 {
			return baseStraightFlush + hi
		}
	}
	var quads, trips, pairs uint16
	for r := 2; r <= 14; r++ {
		switch counts[r] {
		case 4:
			quads |= 1 << r
		case 3:
			trips |= 1 << r
		case 2:
			pairs |= 1 << r
		}
	}
	if quads != 0 {
		q := highest(quads)
		return baseFourOfAKind + q*100 + highest(all&^(1<<q))
	}
	if trips != 0 {
		t := highest(trips)
		if p := highest((trips | pairs) &^ (1 << t)); p != 0 {
			return baseFullHouse + t*100 + p
		}
	}
	var top [5]int
	if flush != 0 {
		topRanks(flush, 5, &top)
		return baseFlush + top[0]*50625 + top[1]*3375 + top[2]*225 + top[3]*15 + top[4]
	}
	if hi := straightHigh(all); hi != 0 {
		return baseStraight + hi
	}
	if trips != 0 {
		t := highest(trips)
		topRanks(all&^(1<<t), 2, &top)
		return baseThreeOfAKind + t*10000 + top[0]*15 + top[1]
	}
	if bits.OnesCount16(pairs) >= 2 {
		hp := highest(pairs)
		lp := highest(pairs &^ (1 << hp))
		return baseTwoPair + hp*10000 + lp*100 + highest(all&^(1<<hp|1<<lp))
	}
	if pairs != 0 {
		p := highest(pairs)
		topRanks(all&^(1<<p), 3, &top)
		return baseOnePair + p*1000000 + top[0]*225 + top[1]*15 + top[2]
	}
	topRanks(all, 5, &top)
	return top[0]*50625 + top[1]*3375 + top[2]*225 + top[3]*15 + top[4]
}

func decodeRank(rank int) HandResult {
	r := HandResult{HandType: HandType(rank / baseOnePair), HandRank: rank}
	v := rank % baseOnePair
	switch r.HandType {
	case RoyalFlush, StraightFlush, Straight:
		r.Kickers = []Rank{Rank(v)}
	case FourOfAKind, FullHouse:
		r.Kickers = []Rank{Rank(v / 100), Rank(v % 100)}
	case ThreeOfAKind:
		k := v % 10000
		r.Kickers = []Rank{Rank(v / 10000), Rank(k / 15), Rank(k % 15)}
	case TwoPair:
		r.Kickers = []Rank{Rank(v / 10000), Rank(v / 100 % 100), Rank(v % 100)}
	case OnePair:
		k := v % 1000000
		r.Kickers = []Rank{Rank(v / 1000000), Rank(k / 225), Rank(k / 15 % 15), Rank(k % 15)}
	default:
		r.Kickers = []Rank{Rank(v / 50625), Rank(v / 3375 % 15), Rank(v / 225 % 15), Rank(v / 15 % 15), Rank(v % 15)}
	}
	return r
}

func EvaluateHand(cards []Card) HandResult {
	if len(cards) < 5 {
		return HandResult{}
	}
	return decodeRank(HandRank(cards))
}

func CompareHands(a, b HandResult) int {
	if a.HandRank > b.HandRank {
		return 1
	}
	if a.HandRank < b.HandRank {
		return -1
	}
	return 0
}

func findWinners(players []Player, communityCards []Card, eligibleIndices []int) []int {
	if len(eligibleIndices) == 0 {
		return nil
	}

	type playerHand struct {
		idx    int
		result HandResult
	}

	var hands []playerHand
	for _, idx := range eligibleIndices {
		if players[idx].Status == PlayerFolded {
			continue
		}
		allCards := append([]Card{}, players[idx].HoleCards...)
		allCards = append(allCards, communityCards...)

		result := EvaluateHand(allCards)
		hands = append(hands, playerHand{idx: idx, result: result})
	}

	if len(hands) == 0 {
		return nil
	}

	sort.Slice(hands, func(i, j int) bool {
		return CompareHands(hands[i].result, hands[j].result) > 0
	})

	winners := []int{hands[0].idx}
	for i := 1; i < len(hands); i++ {
		if CompareHands(hands[i].result, hands[0].result) == 0 {
			winners = append(winners, hands[i].idx)
		} else {
			break
		}
	}

	return winners
}

func getHandDescription(result HandResult) string {
	switch result.HandType {
	case RoyalFlush:
		return "Royal Flush"
	case StraightFlush:
		return "Straight Flush, " + result.Kickers[0].String() + " high"
	case FourOfAKind:
		return "Four of a Kind, " + rankName(result.Kickers[0]) + "s"
	case FullHouse:
		return "Full House, " + rankName(result.Kickers[0]) + "s full of " + rankName(result.Kickers[1]) + "s"
	case Flush:
		return "Flush, " + result.Kickers[0].String() + " high"
	case Straight:
		return "Straight, " + result.Kickers[0].String() + " high"
	case ThreeOfAKind:
		return "Three of a Kind, " + rankName(result.Kickers[0]) + "s"
	case TwoPair:
		return "Two Pair, " + rankName(result.Kickers[0]) + "s and " + rankName(result.Kickers[1]) + "s"
	case OnePair:
		return "Pair of " + rankName(result.Kickers[0]) + "s"
	default:
		if len(result.Kickers) > 0 {
			return result.Kickers[0].String() + " high"
		}
		return "Unknown"
	}
}

func rankName(r Rank) string {
	switch r {
	case Ace:
		return "Ace"
	case King:
		return "King"
	case Queen:
		return "Queen"
	case Jack:
		return "Jack"
	case Ten:
		return "Ten"
	default:
		return r.String()
	}
}
