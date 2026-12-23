package api

import (
	"context"
	"errors"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/rizzwareengineer/no-LLMit/engine/client"
	"github.com/rizzwareengineer/no-LLMit/engine/game"
	"github.com/rizzwareengineer/no-LLMit/engine/history"
)

func TestAStalledHandGivesBackItsChipsAndTheButton(t *testing.T) {
	tbl := testTable(t)
	saver := &fakeSaver{}
	tbl.saver = saver
	tbl.gs = game.NewGame(game.GameConfig{PlayerNames: []string{"A", "B", "C", "D"}, StartingStack: 1000, Stakes: game.Stakes{SmallBlind: 5, BigBlind: 10}})
	tbl.gs.HandNumber, tbl.gs.ButtonIdx = 4, 2
	start, err := tbl.dealHand()
	if err != nil {
		t.Fatal(err)
	}
	if err := tbl.gs.ProcessAction(game.Action{Type: game.ActionRaise, Amount: 40, PlayerIdx: tbl.gs.CurrentPlayerIdx}); err != nil {
		t.Fatal(err)
	}
	tbl.gs.CurrentPlayerIdx = -1
	if tbl.gs.IsHandComplete() || tbl.gs.NeedToAdvanceStreet() {
		t.Fatal("the hand is not stalled")
	}

	asked := askLLM
	defer func() { askLLM = asked }()
	askLLM = func(client.DecisionRequest, time.Duration) (*client.LLMDecisionResponse, error) {
		t.Error("a model was asked in a hand with nobody to act")
		return nil, errors.New("nobody to act")
	}

	tbl.playStreets()
	tbl.endHand(context.Background(), start)
	for i, p := range tbl.gs.Players {
		if p.Stack != start.stacks[i] || p.Winnings != 0 || p.TotalBetThisHand != 0 {
			t.Errorf("%s has %d (winnings %d, in pot %d), want %d back", p.Name, p.Stack, p.Winnings, p.TotalBetThisHand, start.stacks[i])
		}
	}
	if tbl.gs.ButtonIdx != 2 || tbl.recorder != nil || len(saver.saved) != 0 {
		t.Errorf("button %d, recorder %v, saved %v", tbl.gs.ButtonIdx, tbl.recorder, saver.saved)
	}
	if row := shownRow(t, tbl.hub, tbl.cfg.key()); row.State.Players[0].Stack != start.stacks[0] || row.State.Pot != 0 {
		t.Errorf("the table still shows %+v", row.State)
	}
}

func TestACompletedHandWithNoDecisionIsSaved(t *testing.T) {
	tbl := testTable(t)
	saver := &fakeSaver{}
	var saved []history.HandRecord
	tbl.saver, tbl.onSaved = saver, func(h history.HandRecord) { saved = append(saved, h) }
	tbl.promptVer, tbl.provider = "v1", "openrouter"
	tbl.gs = game.NewGame(game.GameConfig{PlayerNames: []string{"A", "B"}, StartingStack: 1000, Stakes: game.Stakes{SmallBlind: 5, BigBlind: 10}})
	tbl.gs.Players[0].Stack, tbl.gs.Players[1].Stack = 3, 7
	asked := 0
	defer func(old func(client.DecisionRequest, time.Duration) (*client.LLMDecisionResponse, error)) {
		askLLM = old
	}(askLLM)
	askLLM = func(client.DecisionRequest, time.Duration) (*client.LLMDecisionResponse, error) {
		asked++
		r := reply("FOLD", 0)
		return &r, nil
	}

	tbl.playHand(context.Background())
	if asked != 0 || len(saved) != 1 {
		t.Fatalf("%d decisions asked, %d hands saved", asked, len(saved))
	}
	h := saved[0]
	if len(h.Actions) != 0 || h.Config.PromptVersion != "v1" || h.Config.Provider != "openrouter" || h.Config.StartingStack != 1000 || h.Schema != history.Schema {
		t.Errorf("record %+v", h)
	}
	net := 0
	for i, start := range []int{3, 7} {
		n := h.Result.Net[i]
		net += n
		if moved := tbl.gs.Players[i].Stack - start; moved != n {
			t.Errorf("seat %d saved net %d, its stack moved by %d", i, n, moved)
		}
	}
	if net != 0 || len(h.Result.Net) != 2 {
		t.Errorf("nets %v", h.Result.Net)
	}
}

func TestAHandAllInFromTheBlindsPausesBeforeEveryStreet(t *testing.T) {
	tbl := testTable(t)
	tbl.gs = game.NewGame(game.GameConfig{PlayerNames: []string{"A", "B"}, StartingStack: 1000, Stakes: game.Stakes{SmallBlind: 5, BigBlind: 10}})
	tbl.gs.Players[0].Stack, tbl.gs.Players[1].Stack = 3, 7
	if _, err := tbl.dealHand(); err != nil {
		t.Fatal(err)
	}
	var paused []game.Street
	tbl.pause = func(d time.Duration) {
		if d != tbl.paced(postActionDelay) {
			t.Errorf("a pause of %v on %s, want %v", d, tbl.gs.Street, tbl.paced(postActionDelay))
		}
		paused = append(paused, tbl.gs.Street)
	}
	tbl.playStreets()
	if want := []game.Street{game.StreetPreflop, game.StreetFlop, game.StreetTurn, game.StreetRiver}; !slices.Equal(paused, want) || !tbl.gs.IsHandComplete() {
		t.Errorf("paused on %v and ended on %s, want a pause on %v and a finished hand", paused, tbl.gs.Street, want)
	}
}

func TestAFallbackMovePausesForTheShortestReadingTime(t *testing.T) {
	defer func(ask func(client.DecisionRequest, time.Duration) (*client.LLMDecisionResponse, error), render func(client.DecisionRequest) (string, error)) {
		askLLM, renderPrompt = ask, render
	}(askLLM, renderPrompt)
	renderPrompt = func(client.DecisionRequest) (string, error) { return "", nil }
	unread, rejected := reply("FOLD", 0), reply("CHECK", 0)
	unread.Status = history.StatusIllegal
	for name, r := range map[string]client.LLMDecisionResponse{"an illegal reply": unread, "a move the engine rejects": rejected} {
		r.Reason = strings.Repeat("because ", 100)
		askLLM = func(client.DecisionRequest, time.Duration) (*client.LLMDecisionResponse, error) { return &r, nil }
		tbl := testTable(t)
		tbl.floor.pace = 1e-3
		if _, err := tbl.dealHand(); err != nil {
			t.Fatal(err)
		}
		var paused []time.Duration
		tbl.pause = func(d time.Duration) { paused = append(paused, d) }
		tbl.playTurn("2026-11-13")
		if want := []time.Duration{tbl.paced(minReasoning), tbl.paced(postActionDelay)}; !slices.Equal(paused, want) {
			t.Errorf("%s: paused %v, want %v", name, paused, want)
		}
	}
}

func TestAgreement(t *testing.T) {
	p := func(action string, amount int) *history.ParsedAction {
		return &history.ParsedAction{Action: action, Amount: amount}
	}
	cases := []struct {
		parsed  *history.ParsedAction
		applied history.AppliedAction
		want    bool
	}{
		{p("FOLD", 0), history.AppliedAction{Type: "FOLD"}, true},
		{p("CHECK", 0), history.AppliedAction{Type: "CHECK"}, true},
		{p("CALL", 0), history.AppliedAction{Type: "CALL", Amount: 20}, true},
		{p("CALL", 0), history.AppliedAction{Type: "ALL_IN", Amount: 70}, true},
		{p("RAISE", 60), history.AppliedAction{Type: "RAISE", Amount: 60}, true},
		{p("RAISE", 60), history.AppliedAction{Type: "BET", Amount: 60}, true},
		{p("RAISE", 60), history.AppliedAction{Type: "ALL_IN", Amount: 60}, true},
		{p("ALL_IN", 0), history.AppliedAction{Type: "ALL_IN", Amount: 900}, true},
		{p("ALL_IN", 0), history.AppliedAction{Type: "FOLD"}, false},
		{p("RAISE", 60), history.AppliedAction{Type: "RAISE", Amount: 80}, false},
		{p("RAISE", 60), history.AppliedAction{Type: "RAISE", Amount: 40}, false},
		{p("RAISE", 60), history.AppliedAction{Type: "ALL_IN", Amount: 80}, false},
		{p("CALL", 0), history.AppliedAction{Type: "FOLD"}, false},
		{p("CHECK", 0), history.AppliedAction{Type: "FOLD"}, false},
		{p("BET", 60), history.AppliedAction{Type: "BET", Amount: 60}, false},
		{nil, history.AppliedAction{Type: "FOLD"}, false},
	}
	for _, c := range cases {
		if got := agrees(c.parsed, c.applied); got != c.want {
			t.Errorf("agrees(%+v, %+v) = %v", c.parsed, c.applied, got)
		}
	}
}
