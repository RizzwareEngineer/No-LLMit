package game

import (
	"strings"
	"testing"
)

func ranked(s string) HandResult { return EvaluateHand(hand(strings.Fields(s)...)) }

func TestHandCategories(t *testing.T) {
	cases := []struct {
		name  string
		cards string
		want  HandType
	}{
		{"five unrelated cards are a high card hand", "Ah Jd 8c 5s 3h 2d 9c", HighCard},
		{"two cards of one rank are a pair", "Ah Ad 8c 5s 3h Jd 9c", OnePair},
		{"two pairs are two pair", "Ah Ad 8c 8s 3h Jd 9c", TwoPair},
		{"three cards of one rank are three of a kind", "Ah Ad Ac 5s 3h Jd 9c", ThreeOfAKind},
		{"five ranks in a row are a straight", "9h Td Jc Qs Kh 2d 3c", Straight},
		{"ace two three four five is a straight", "Ah 2d 3c 4s 5h Jd 9c", Straight},
		{"ten jack queen king ace is a straight", "Th Jd Qc Ks Ah 2d 3c", Straight},
		{"queen king ace two three is not a straight", "Qh Kd Ac 2s 3h 7d 9c", HighCard},
		{"five cards of one suit are a flush", "2h 7h 9h Jh Kh 3d 4c", Flush},
		{"three of a kind and a pair are a full house", "Ah Ad Ac 5s 5h Jd 9c", FullHouse},
		{"four cards of one rank are four of a kind", "Ah Ad Ac As 5h Jd 9c", FourOfAKind},
		{"a straight in one suit is a straight flush", "5s 6s 7s 8s 9s Ah Ad", StraightFlush},
		{"ace to five in one suit is a straight flush", "As 2s 3s 4s 5s Kh Kd", StraightFlush},
		{"ten to ace in one suit is a royal flush", "Ts Js Qs Ks As 2h 2d", RoyalFlush},
		{"a flush and a separate straight in seven cards rank as the flush", "2h 4h 6h 8h Th 7c 9d", Flush},
		{"three pair rank as two pair", "Ah Ad Kc Ks 3h 3d 9c", TwoPair},
		{"two sets of three of a kind rank as a full house", "Ah Ad Ac Ks Kh Kd 9c", FullHouse},
		{"four of a kind with a pair beside it ranks as four of a kind", "Ah Ad Ac As Kh Kd 9c", FourOfAKind},
		{"a straight flush beats the full house in the same seven cards", "5s 6s 7s 8s 9s 9h 9d", StraightFlush},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			if got := ranked(c.cards).HandType; got != c.want {
				t.Errorf("%s ranks as %s, want %s", c.cards, got, c.want)
			}
		})
	}
	t.Run("fewer than five cards make no hand", func(t *testing.T) {
		if got := ranked("Ah Ad Ac As"); got.HandRank != 0 || got.Kickers != nil {
			t.Errorf("four cards ranked %+v", got)
		}
	})
	t.Run("exactly five cards are ranked as they are", func(t *testing.T) {
		if got := ranked("Ah Ad Ac Ks Kh"); got.HandType != FullHouse {
			t.Errorf("five cards ranked %s", got.HandType)
		}
	})
}

func TestHandOrder(t *testing.T) {
	cases := []struct {
		name          string
		better, worse string
	}{
		{"a royal flush beats a straight flush", "Ts Js Qs Ks As", "9h Th Jh Qh Kh"},
		{"a straight flush beats four of a kind", "5s 6s 7s 8s 9s", "Ah Ad Ac As Kh"},
		{"four of a kind beats a full house", "2h 2d 2c 2s 3h", "Ah Ad Ac Ks Kh"},
		{"a full house beats a flush", "2h 2d 2c 3s 3h", "Ah Kh Qh Jh 9h"},
		{"a flush beats a straight", "2h 4h 6h 8h Th", "Th Jd Qc Ks Ah"},
		{"a straight beats three of a kind", "Ah 2d 3c 4s 5h", "Ah Ad Ac Ks Qh"},
		{"three of a kind beats two pair", "2h 2d 2c 3s 4h", "Ah Ad Kc Ks Qh"},
		{"two pair beats one pair", "2h 2d 3c 3s 4h", "Ah Ad Kc Qs Jh"},
		{"one pair beats a high card", "2h 2d 3c 4s 5h", "Ah Kd Qc Js 9h"},

		{"a high card hand is decided by its highest card", "Ah 7d 5c 4s 2h", "Kh Qd Jc 9s 8h"},
		{"a high card hand ties on the first card and is decided by the second", "Ah Kd 5c 4s 2h", "Ah Qd Jc 9s 8h"},
		{"a high card hand is decided by the third card", "Ah Kd Qc 4s 2h", "Ah Kd Jc 9s 8h"},
		{"a high card hand is decided by the fourth card", "Ah Kd Qc Js 2h", "Ah Kd Qc 9s 8h"},
		{"a high card hand is decided by the fifth card", "Ah Kd Qc Js 9h", "Ah Kd Qc Js 8h"},

		{"the higher pair wins", "3h 3d 4c 5s 6h", "2h 2d Ac Ks Qh"},
		{"the same pair is decided by the first kicker", "8h 8d Ac 3s 2h", "8s 8c Kc Qs Jh"},
		{"the same pair is decided by the second kicker", "8h 8d Ac Ks 2h", "8s 8c Ad Qs Jh"},
		{"the same pair is decided by the third kicker", "8h 8d Ac Ks Qh", "8s 8c Ad Kd Jh"},

		{"two pair is decided by the higher pair", "Ah Ad 2c 2s 3h", "Kh Kd Qc Qs Jh"},
		{"two pair with the same top pair is decided by the lower pair", "Ah Ad 4c 4s 2h", "As Ac 3c 3s Kh"},
		{"two pair with both pairs the same is decided by the kicker", "Ah Ad 4c 4s 3h", "As Ac 4d 4h 2h"},

		{"three of a kind is decided by its rank", "3h 3d 3c 4s 5h", "2h 2d 2c As Kh"},
		{"three of a kind of the same rank is decided by the first kicker", "7h 7d 7c As 2h", "7s 7h 7d Ks Qh"},
		{"three of a kind of the same rank is decided by the second kicker", "7h 7d 7c As 3h", "7s 7h 7d Ad 2h"},

		{"the higher straight wins", "3h 4d 5c 6s 7h", "2h 3d 4c 5s 6h"},
		{"a six-high straight beats the wheel", "2h 3d 4c 5s 6h", "Ah 2d 3c 4s 5h"},
		{"an ace-high straight beats a king-high straight", "Th Jd Qc Ks Ah", "9h Td Jc Qs Kh"},

		{"a flush is decided by its highest card", "Ah 3h 4h 5h 7h", "Kd Qd Jd 9d 8d"},
		{"a flush is decided by its second card", "Ah Kh 4h 5h 7h", "Ad Qd Jd 9d 8d"},
		{"a flush is decided by its third card", "Ah Kh Qh 3h 2h", "Ad Kd Jd 9d 8d"},
		{"a flush is decided by its fourth card", "Ah Kh Qh Jh 2h", "Ad Kd Qd 9d 8d"},
		{"a flush is decided by its fifth card", "Ah Kh Qh Jh 9h", "Ad Kd Qd Jd 8d"},

		{"a full house is decided by its three of a kind first", "3h 3d 3c 2s 2h", "2d 2c 2s Ah Ad"},
		{"a full house with the same three of a kind is decided by its pair", "3h 3d 3c As Ah", "3s 3h 3d Ks Kh"},

		{"four of a kind is decided by its rank", "3h 3d 3c 3s 2h", "2h 2d 2c 2s Ah"},
		{"four of a kind of the same rank is decided by the kicker", "9h 9c 9d 9s Ah", "9h 9c 9d 9s Kh"},

		{"the higher straight flush wins", "6s 7s 8s 9s Ts", "5h 6h 7h 8h 9h"},
		{"a six-high straight flush beats the steel wheel", "2h 3h 4h 5h 6h", "As 2s 3s 4s 5s"},
		{"the steel wheel beats four aces", "As 2s 3s 4s 5s", "Ah Ad Ac As Kh"},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			b, w := ranked(c.better), ranked(c.worse)
			if CompareHands(b, w) != 1 || CompareHands(w, b) != -1 {
				t.Errorf("%s (%s %d) should beat %s (%s %d)", c.better, b.HandType, b.HandRank, c.worse, w.HandType, w.HandRank)
			}
		})
	}
}

func TestHandTies(t *testing.T) {
	cases := []struct {
		name string
		a, b string
	}{
		{"the same high cards in other suits tie", "Ah Kd Qc Js 9h", "As Kc Qd Jh 9s"},
		{"the same straight in other suits ties", "9h Td Jc Qs Kh", "9s Tc Jd Qh Ks"},
		{"two royal flushes tie", "Ts Js Qs Ks As", "Th Jh Qh Kh Ah"},
		{"the board plays when no hole card improves it", "2c 3d Ah Kh Qh Jh Th", "4c 5d Ah Kh Qh Jh Th"},
		{"a hole card below the board's fifth card does not play", "2c 3d Ah Kd 9c 7s 5h", "4c 3h Ah Kd 9c 7s 5h"},
		{"a sixth card in the flush suit does not play when it is the lowest", "2h 3c Ah Kh Qh Jh 9h", "4d 5c Ah Kh Qh Jh 9h"},
		{"a pair on the board with the same kickers ties", "2c 3d Ah Ad Kc Qs Jh", "2s 4h Ah Ad Kc Qs Jh"},
		{"four of a kind on the board with an ace kicker on the board ties", "2c 3d 9h 9c 9d 9s Ah", "Kc Qd 9h 9c 9d 9s Ah"},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			if got := CompareHands(ranked(c.a), ranked(c.b)); got != 0 {
				t.Errorf("%s against %s compares %d, want a tie", c.a, c.b, got)
			}
		})
	}
	t.Run("a hole card that beats the board's fifth card breaks the tie", func(t *testing.T) {
		if got := CompareHands(ranked("6c 3d Ah Kd 9c 7s 5h"), ranked("4c 3h Ah Kd 9c 7s 5h")); got != 1 {
			t.Errorf("compares %d, want 1", got)
		}
	})
	t.Run("a seven-card hand plays its best five cards", func(t *testing.T) {
		best, five := ranked("2c 3d Ah Ad Kc Qs Jh"), ranked("Ah Ad Kc Qs Jh")
		if CompareHands(best, five) != 0 {
			t.Errorf("%+v and %+v differ", best, five)
		}
	})
	t.Run("three pair plays the two highest pairs and the best remaining card", func(t *testing.T) {
		if got := CompareHands(ranked("Ah Ad Kc Ks 3h 3d 9c"), ranked("Ah Ad Kc Ks 9c 2h 2d")); got != 0 {
			t.Errorf("compares %d, want a tie on aces and kings with a nine", got)
		}
	})
	t.Run("two sets of three of a kind play the higher set full of the lower", func(t *testing.T) {
		if got := CompareHands(ranked("Ah Ad Ac Ks Kh Kd 2c"), ranked("Ah Ad Ac Ks Kh 2d 3c")); got != 0 {
			t.Errorf("compares %d, want a tie on aces full of kings", got)
		}
	})
	t.Run("a six-card straight plays its top five", func(t *testing.T) {
		if got := ranked("4c 5d 6h 7s 8c 9d Kh"); got.HandType != Straight || got.Kickers[0] != Nine {
			t.Errorf("ranked %s %v, want a nine-high straight", got.HandType, got.Kickers)
		}
	})
	t.Run("a seven-card flush plays its five highest", func(t *testing.T) {
		if got := CompareHands(ranked("2h 3h 5h 7h 9h Jh Kh"), ranked("5h 7h 9h Jh Kh")); got != 0 {
			t.Errorf("compares %d, want the five highest hearts", got)
		}
	})
	t.Run("ace two three four five six plays as the six-high straight", func(t *testing.T) {
		if got := ranked("Ah 2d 3c 4s 5h 6d Kc"); got.HandType != Straight || got.Kickers[0] != Six {
			t.Errorf("ranked %s %v, want a six-high straight", got.HandType, got.Kickers)
		}
	})
}

func TestHandDescriptions(t *testing.T) {
	cases := []struct {
		name  string
		cards string
		want  string
	}{
		{"a royal flush is described as a royal flush", "Ts Js Qs Ks As 2h 3d", "Royal Flush"},
		{"a straight flush is described by its top card", "5s 6s 7s 8s 9s Ah Ad", "Straight Flush, 9 high"},
		{"the steel wheel is described as five high", "As 2s 3s 4s 5s Kh Kd", "Straight Flush, 5 high"},
		{"four of a kind is described by its rank", "Kh Kd Kc Ks 5h Jd 9c", "Four of a Kind, Kings"},
		{"a full house is described as its three of a kind full of its pair", "Th Td Tc 5s 5h Jd 9c", "Full House, Tens full of 5s"},
		{"a flush is described by its top card", "2h 7h 9h Jh Kh 3d 4c", "Flush, K high"},
		{"a straight is described by its top card", "6h 7d 8c 9s Th 2d 3c", "Straight, T high"},
		{"the wheel is described as five high", "Ah 2d 3c 4s 5h Jd 9c", "Straight, 5 high"},
		{"three of a kind is described by its rank", "Qh Qd Qc 5s 3h Jd 9c", "Three of a Kind, Queens"},
		{"two pair is described by both pairs, higher first", "8h 8d Ac As 3h Jd 9c", "Two Pair, Aces and 8s"},
		{"one pair is described by its rank", "Jh Jd 8c 5s 3h 2d 9c", "Pair of Jacks"},
		{"a high card hand is described by its top card", "Ah Jd 8c 5s 3h 2d 9c", "A high"},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			if got := getHandDescription(ranked(c.cards)); got != c.want {
				t.Errorf("%s is described %q, want %q", c.cards, got, c.want)
			}
		})
	}
	t.Run("a hand with no cards is described as unknown", func(t *testing.T) {
		if got := getHandDescription(HandResult{}); got != "Unknown" {
			t.Errorf("described %q", got)
		}
	})
}
