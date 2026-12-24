package game

import (
	"fmt"
	"slices"
)

func (gs *GameState) StartHandWithDeck(order []string) error {
	cards := make([]Card, 0, len(order))
	for _, s := range order {
		c, err := ParseCard(s)
		if err != nil {
			return err
		}
		if slices.Contains(cards, c) {
			return fmt.Errorf("card %s is in the deck twice", s)
		}
		cards = append(cards, c)
	}
	if len(cards) != 52 {
		return fmt.Errorf("the deck has %d cards, not 52", len(cards))
	}
	return gs.startHand(cards)
}
