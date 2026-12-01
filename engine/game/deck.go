package game

import (
	"math/rand"
	"os"
	"strconv"
	"time"
)

type Deck struct {
	cards []Card
	index int
	rng   *rand.Rand
}

func NewDeck() *Deck {
	d := &Deck{
		cards: make([]Card, 52),
		index: 0,
		rng:   rand.New(rand.NewSource(deckSeed())),
	}
	d.initCards()
	d.Shuffle()
	return d
}

func deckSeed() int64 {
	if v, err := strconv.ParseInt(os.Getenv("FIXTURE_SEED"), 10, 64); err == nil {
		return v
	}
	return time.Now().UnixNano()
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
