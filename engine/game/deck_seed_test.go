package game

import (
	"slices"
	"testing"
	"testing/synctest"
)

func TestASeedDealsTheSameCards(t *testing.T) {
	a, b := NewDeck(42).Deal(52), NewDeck(42).Deal(52)
	for i := range a {
		if a[i] != b[i] {
			t.Fatalf("card %d differs with the same seed: %v vs %v", i, a[i], b[i])
		}
	}
}

func TestUnseededDecksOfTheSameInstantDiffer(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		if slices.Equal(NewDeck(0).Deal(52), NewDeck(0).Deal(52)) {
			t.Fatal("two unseeded decks dealt the same 52 cards")
		}
	})
}
