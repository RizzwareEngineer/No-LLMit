package game

import "testing"

func TestCardsReadAsTheyAreWritten(t *testing.T) {
	texts := []string{
		"2h", "3h", "4h", "5h", "6h", "7h", "8h", "9h", "Th", "Jh", "Qh", "Kh", "Ah",
		"2d", "3d", "4d", "5d", "6d", "7d", "8d", "9d", "Td", "Jd", "Qd", "Kd", "Ad",
		"2c", "3c", "4c", "5c", "6c", "7c", "8c", "9c", "Tc", "Jc", "Qc", "Kc", "Ac",
		"2s", "3s", "4s", "5s", "6s", "7s", "8s", "9s", "Ts", "Js", "Qs", "Ks", "As",
	}
	for i, text := range texts {
		want := Card{Rank: Two + Rank(i%13), Suit: Hearts + Suit(i/13)}
		got, err := ParseCard(text)
		if err != nil || got != want {
			t.Errorf("%s reads as %+v, %v, want %+v", text, got, err, want)
		}
		if want.String() != text {
			t.Errorf("%+v is written %s, want %s", want, want, text)
		}
	}
}

func TestATenReadsFromBothSpellings(t *testing.T) {
	for _, text := range []string{"10h", "Th"} {
		if got, err := ParseCard(text); err != nil || got != (Card{Rank: Ten, Suit: Hearts}) {
			t.Errorf("%s reads as %+v, %v", text, got, err)
		}
	}
}

func TestFaultyCardsAreRefused(t *testing.T) {
	cases := map[string]string{
		"":     "invalid card string: ",
		"h":    "invalid card string: h",
		"1h":   "invalid rank: 1",
		"th":   "invalid rank: t",
		"11h":  "invalid rank: 11",
		"23h":  "invalid rank: 23",
		"910h": "invalid rank: 910",
		" Ah":  "invalid rank:  A",
		"Zz":   "invalid rank: Z",
		"Az":   "invalid suit: z",
		"AH":   "invalid suit: H",
		"10":   "invalid rank: 1",
		"A ":   "invalid suit:  ",
	}
	for text, want := range cases {
		if got, err := ParseCard(text); err == nil || err.Error() != want || got != (Card{}) {
			t.Errorf("%q reads as %+v, %v, want the error %q", text, got, err, want)
		}
	}
}
