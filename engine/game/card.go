package game

import (
	"cmp"
	"fmt"
	"slices"
)

var (
	rankTexts = []string{"2", "3", "4", "5", "6", "7", "8", "9", "T", "J", "Q", "K", "A"}
	suitTexts = []string{"h", "d", "c", "s"}
)

type Suit int

const (
	Hearts Suit = iota
	Diamonds
	Clubs
	Spades
)

func (s Suit) String() string { return suitTexts[s] }

func CardStrings(cards []Card) []string {
	out := make([]string, len(cards))
	for i, c := range cards {
		out[i] = c.String()
	}
	return out
}

type Rank int

const (
	Two   Rank = 2
	Three Rank = 3
	Four  Rank = 4
	Five  Rank = 5
	Six   Rank = 6
	Seven Rank = 7
	Eight Rank = 8
	Nine  Rank = 9
	Ten   Rank = 10
	Jack  Rank = 11
	Queen Rank = 12
	King  Rank = 13
	Ace   Rank = 14
)

func (r Rank) String() string { return rankTexts[r-Two] }

type Card struct {
	Rank Rank
	Suit Suit
}

func (c Card) String() string {
	return c.Rank.String() + c.Suit.String()
}

var buttonSuitOrder = [...]int{Clubs: 1, Diamonds: 2, Hearts: 3, Spades: 4}

func (c Card) compareForButton(other Card) int {
	return cmp.Or(cmp.Compare(c.Rank, other.Rank), cmp.Compare(buttonSuitOrder[c.Suit], buttonSuitOrder[other.Suit]))
}

func ParseCard(s string) (Card, error) {
	if len(s) < 2 {
		return Card{}, fmt.Errorf("invalid card string: %s", s)
	}
	rankText, suitText := s[:len(s)-1], s[len(s)-1:]
	rank, suit := slices.Index(rankTexts, rankText), slices.Index(suitTexts, suitText)
	if rankText == "10" {
		rank = int(Ten - Two)
	}
	if rank < 0 {
		return Card{}, fmt.Errorf("invalid rank: %s", rankText)
	}
	if suit < 0 {
		return Card{}, fmt.Errorf("invalid suit: %s", suitText)
	}
	return Card{Rank: Two + Rank(rank), Suit: Suit(suit)}, nil
}
