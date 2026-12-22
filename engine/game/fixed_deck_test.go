package game

import (
	"reflect"
	"strings"
	"testing"
)

func fullDeck() []string {
	d := &Deck{cards: make([]Card, 52)}
	d.initCards()
	return CardStrings(d.cards)
}

func TestStartHandWithDeckDealsTheGivenOrder(t *testing.T) {
	order := fullDeck()
	gs := NewGame(GameConfig{PlayerNames: []string{"A", "B", "C"}, StartingStack: 100, Stakes: Stakes{SmallBlind: 1, BigBlind: 2}})
	gs.ButtonIdx = 2
	if err := gs.StartHandWithDeck(order); err != nil {
		t.Fatal(err)
	}
	want := map[int][]string{0: {order[0], order[3]}, 1: {order[1], order[4]}, 2: {order[2], order[5]}}
	for seat, cards := range want {
		if got := CardStrings(gs.Players[seat].HoleCards); strings.Join(got, " ") != strings.Join(cards, " ") {
			t.Fatalf("seat %d got %v, want %v", seat, got, cards)
		}
	}
	if gs.ButtonIdx != 2 || gs.HandNumber != 1 {
		t.Fatalf("button %d hand %d", gs.ButtonIdx, gs.HandNumber)
	}
	if gs.Players[0].CurrentBet != 1 || gs.Players[1].CurrentBet != 2 {
		t.Fatalf("blinds %d %d", gs.Players[0].CurrentBet, gs.Players[1].CurrentBet)
	}
	for gs.IsWaitingForAction() {
		next, err := gs.TryAction(Action{Type: ActionCall, PlayerIdx: gs.CurrentPlayerIdx})
		if err != nil {
			next, err = gs.TryAction(Action{Type: ActionCheck, PlayerIdx: gs.CurrentPlayerIdx})
		}
		if err != nil {
			t.Fatal(err)
		}
		*gs = *next
		for !gs.IsHandComplete() && gs.NeedToAdvanceStreet() {
			if err := gs.AdvanceStreet(); err != nil {
				t.Fatal(err)
			}
		}
	}
	wantBoard := []string{order[7], order[8], order[9], order[11], order[13]}
	if got := CardStrings(gs.CommunityCards); strings.Join(got, " ") != strings.Join(wantBoard, " ") {
		t.Fatalf("board %v, want %v", got, wantBoard)
	}

	first := NewGame(GameConfig{PlayerNames: []string{"A", "B", "C"}, StartingStack: 100, Stakes: Stakes{SmallBlind: 1, BigBlind: 2}})
	first.ButtonIdx = 0
	if err := first.StartHandWithDeck(order); err != nil {
		t.Fatal(err)
	}
	wantFromSeat1 := map[int][]string{1: {order[0], order[3]}, 2: {order[1], order[4]}, 0: {order[2], order[5]}}
	for seat, cards := range wantFromSeat1 {
		if got := CardStrings(first.Players[seat].HoleCards); strings.Join(got, " ") != strings.Join(cards, " ") {
			t.Errorf("button on seat 0: seat %d got %v, want %v", seat, got, cards)
		}
	}
}

func TestStartHandWithDeckRejectsABadDeck(t *testing.T) {
	order := fullDeck()
	cases := map[string][]string{
		"short":      order[:51],
		"twice":      append(append([]string{}, order[:51]...), order[0]),
		"unreadable": append(append([]string{}, order[:51]...), "Zz"),
	}
	for name, deck := range cases {
		gs := NewGame(GameConfig{PlayerNames: []string{"A", "B"}, StartingStack: 100, Stakes: Stakes{SmallBlind: 1, BigBlind: 2}})
		if err := gs.StartHandWithDeck(deck); err == nil {
			t.Fatalf("%s: accepted", name)
		}
		if gs.HandNumber != 0 {
			t.Fatalf("%s: started a hand", name)
		}
	}
}

func TestARecordedDeckOrderDealsTheSameHandAgain(t *testing.T) {
	played := dealtAndPlayed(t, []int{1000, 1000, 1000}, checkedToTheRiver...)
	again := newTable(1000, 1000, 1000)
	if err := again.StartHandWithDeck(played.DeckOrder()); err != nil {
		t.Fatal(err)
	}
	play(t, again, checkedToTheRiver...)
	for i := range played.Players {
		if got, want := CardStrings(again.Players[i].HoleCards), CardStrings(played.Players[i].HoleCards); !reflect.DeepEqual(got, want) {
			t.Errorf("seat %d holds %v, the recorded hand dealt %v", i, got, want)
		}
	}
	if got, want := CardStrings(again.CommunityCards), CardStrings(played.CommunityCards); !reflect.DeepEqual(got, want) {
		t.Errorf("board %v, the recorded hand dealt %v", got, want)
	}
}
