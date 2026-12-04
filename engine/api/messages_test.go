package api

import (
	"slices"
	"testing"

	"github.com/rizzwareengineer/no-LLMit/engine/game"
)

func TestWinChanceShowsEachSeatItsOwnChanceAndNoneToAFoldedSeat(t *testing.T) {
	gs := game.NewGame(game.GameConfig{PlayerNames: []string{"A", "B", "C"}, StartingStack: 1000, Stakes: game.Stakes{SmallBlind: 5, BigBlind: 10}})
	deck := []string{"Ah", "Kc", "7d", "Ad", "Ks", "2c", "3s", "Qh", "9d", "4c", "5s", "Jh", "6d", "8h"}
	for _, c := range game.CardStrings(game.NewDeck(0).Deal(52)) {
		if !slices.Contains(deck, c) {
			deck = append(deck, c)
		}
	}
	if err := gs.StartHandWithDeck(deck); err != nil {
		t.Fatal(err)
	}
	seat := func(card string) int {
		for i, p := range gs.Players {
			if slices.Contains(game.CardStrings(p.HoleCards), card) {
				return i
			}
		}
		t.Fatalf("nobody holds %s", card)
		return -1
	}
	aces, kings := seat("Ah"), seat("Kc")
	for !RunningOut(gs) {
		typ := game.ActionFold
		if i := gs.CurrentPlayerIdx; i == aces || i == kings {
			typ = game.ActionAllIn
		}
		if err := gs.ProcessAction(game.Action{Type: typ, PlayerIdx: gs.CurrentPlayerIdx}); err != nil {
			t.Fatal(err)
		}
	}
	WarmWinChances(gs)
	got := ConvertGameState(gs).Players
	if gs.Street != game.StreetPreflop || got[3-aces-kings].WinChance != nil || got[aces].WinChance == nil || got[kings].WinChance == nil {
		t.Fatalf("on the %v: chances %v, %v and %v for the aces, the kings and the folded seat", gs.Street, got[aces].WinChance, got[kings].WinChance, got[3-aces-kings].WinChance)
	}
	if a, k := *got[aces].WinChance, *got[kings].WinChance; a < 80 || a > 84 || a+k != 100 {
		t.Errorf("AA against KK before the flop shows %d to %d, want about 82 to 18", a, k)
	}
}
