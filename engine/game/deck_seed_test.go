package game

import "testing"

func TestASeedDealsTheSameCards(t *testing.T) {
	a, b := NewDeck(42).Deal(52), NewDeck(42).Deal(52)
	for i := range a {
		if a[i] != b[i] {
			t.Fatalf("card %d differs with the same seed: %v vs %v", i, a[i], b[i])
		}
	}
	c, d := NewDeck(0).Deal(52), NewDeck(0).Deal(52)
	same := true
	for i := range c {
		same = same && c[i] == d[i]
	}
	if same {
		t.Fatal("two unseeded decks dealt the same 52 cards")
	}
}
