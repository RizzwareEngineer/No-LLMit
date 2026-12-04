package game

import "fmt"

func (gs *GameState) StartHandWithDeck(order []string) error {
	cards := make([]Card, 0, len(order))
	seen := map[Card]bool{}
	for _, s := range order {
		c, err := ParseCard(s)
		if err != nil {
			return err
		}
		if seen[c] {
			return fmt.Errorf("card %s is in the deck twice", s)
		}
		seen[c] = true
		cards = append(cards, c)
	}
	if len(cards) != 52 {
		return fmt.Errorf("the deck has %d cards, not 52", len(cards))
	}
	if err := gs.StartHand(); err != nil {
		return err
	}
	gs.deck.cards, gs.deck.index = cards, 0
	for i := range gs.Players {
		gs.Players[i].HoleCards = []Card{}
	}
	gs.dealHoleCards()
	return nil
}
