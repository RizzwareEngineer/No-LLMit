package game

import "math/rand"

type Deck struct {
	cards []Card
	index int
	rng   *rand.Rand
}

func NewDeck(seed int64) *Deck {
	if seed == 0 {
		seed = rand.Int63()
	}
	d := &Deck{
		cards: FullDeck(),
		rng:   rand.New(rand.NewSource(seed)),
	}
	d.Shuffle()
	return d
}

func FullDeck() []Card {
	cards := make([]Card, 0, 52)
	for suit := Hearts; suit <= Spades; suit++ {
		for rank := Two; rank <= Ace; rank++ {
			cards = append(cards, Card{Rank: rank, Suit: suit})
		}
	}
	return cards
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
