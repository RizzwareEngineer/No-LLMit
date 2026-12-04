package game

import (
	"math/rand"
	"time"
)

type Deck struct {
	cards []Card
	index int
	rng   *rand.Rand
}

func NewDeck(seed int64) *Deck {
	if seed == 0 {
		seed = time.Now().UnixNano()
	}
	d := &Deck{
		cards: make([]Card, 52),
		index: 0,
		rng:   rand.New(rand.NewSource(seed)),
	}
	d.initCards()
	d.Shuffle()
	return d
}

func (d *Deck) initCards() {
	i := 0
	for suit := Hearts; suit <= Spades; suit++ {
		for rank := Two; rank <= Ace; rank++ {
			d.cards[i] = Card{Rank: rank, Suit: suit}
			i++
		}
	}
}

func (d *Deck) Shuffle() {
	for i := len(d.cards) - 1; i > 0; i-- {
		j := d.rng.Intn(i + 1)
		d.cards[i], d.cards[j] = d.cards[j], d.cards[i]
	}
	d.index = 0
}

func (d *Deck) Deal(n int) []Card {
	if d.index+n > len(d.cards) {
		return nil
	}

	cards := make([]Card, n)
	copy(cards, d.cards[d.index:d.index+n])
	d.index += n
	return cards
}

func (d *Deck) burn() {
	d.index++
}
