package api

import (
	"context"
	"slices"
	"strings"
	"testing"
	"testing/synctest"
	"time"

	"github.com/rizzwareengineer/no-LLMit/engine/client"
	"github.com/rizzwareengineer/no-LLMit/engine/game"
	"github.com/rizzwareengineer/no-LLMit/engine/history"
)

func TestACompletedHandWithNoDecisionIsSaved(t *testing.T) {
	tbl := testTable(t)
	saver := &fakeSaver{}
	var saved []history.HandRecord
	tbl.floor.saver, tbl.floor.onSaved = saver, func(h history.HandRecord) { saved = append(saved, h) }
	tbl.promptInfo = promptA
	tbl.gs = game.NewGame(game.GameConfig{PlayerNames: []string{"A", "B"}, StartingStack: 1000, Stakes: game.Stakes{SmallBlind: 5, BigBlind: 10}})
	tbl.gs.Players[0].Stack, tbl.gs.Players[1].Stack = 3, 7
	asked := 0
	decide := func(client.DecisionRequest, time.Duration) (*client.LLMDecisionResponse, error) {
		asked++
		r := reply("FOLD", 0)
		return &r, nil
	}
	tbl.floor.models = fakeModels{decide: decide}

	tbl.playHand(context.Background())
	if asked != 0 || len(saved) != 1 {
		t.Fatalf("%d decisions asked, %d hands saved", asked, len(saved))
	}
	h := saved[0]
	if len(h.Actions) != 0 || h.Config.PromptVersion != "vA" || h.Config.Provider != "openrouter" || h.Config.StartingStack != 1000 || h.Schema != history.Schema {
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
	synctest.Test(t, func(t *testing.T) {
		tbl := testTable(t)
		tbl.floor.pace = 0.6
		tbl.gs = game.NewGame(game.GameConfig{PlayerNames: []string{"A", "B"}, StartingStack: 1000, Stakes: game.Stakes{SmallBlind: 5, BigBlind: 10}})
		tbl.gs.Players[0].Stack, tbl.gs.Players[1].Stack = 3, 7
		rows := watchRows(t, tbl.floor.hub)
		if err := tbl.dealHand(); err != nil {
			t.Fatal(err)
		}
		tbl.playStreets()
		end := time.Now()
		seen := rows(tbl)
		var paused []string
		for i, wait := range waitsAfter(seen, end)[:len(seen)-1] {
			street := seen[i].State.Street
			if wait != tbl.floor.paced(postActionDelay) {
				t.Errorf("a pause of %v on %s, want %v", wait, street, tbl.floor.paced(postActionDelay))
			}
			paused = append(paused, street)
		}
		if want := []string{"preflop", "flop", "turn", "river"}; !slices.Equal(paused, want) || !tbl.gs.IsHandComplete() {
			t.Errorf("paused on %v and ended on %s, want a pause on %v and a finished hand", paused, tbl.gs.Street, want)
		}
	})
}

func TestTheLastAllInOnTheRiverEndsTheHandWithoutAnotherPause(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		tbl := testTable(t)
		tbl.floor.pace = 1e-6
		tbl.floor.models = fakeModels{decide: func(req client.DecisionRequest, _ time.Duration) (*client.LLMDecisionResponse, error) {
			r := reply(req.LegalActions[1].Type, 0)
			if len(req.Streets) == 4 {
				r = reply(req.LegalActions[len(req.LegalActions)-1].Type, 0)
			}
			return &r, nil
		}}
		rows := watchRows(t, tbl.floor.hub)
		if err := tbl.dealHand(); err != nil {
			t.Fatal(err)
		}
		tbl.playStreets()
		allIn := 0
		for _, r := range rows(tbl) {
			if r.State.RunOut {
				t.Errorf("a pause on the %s with nobody left to act", r.State.Street)
			}
			allIn = 0
			for _, p := range r.State.Players {
				if p.Status == "all-in" {
					allIn++
				}
			}
		}
		if board := len(tbl.gs.CommunityCards); board != 5 || allIn < 2 {
			t.Errorf("%d cards on the board and %d players all-in, want 5 and at least 2", board, allIn)
		}
	})
}

func TestAFallbackMovePausesForTheShortestReadingTime(t *testing.T) {
	unread, rejected := reply("FOLD", 0), reply("CHECK", 0)
	unread.Status = history.StatusIllegal
	for name, r := range map[string]client.LLMDecisionResponse{"an illegal reply": unread, "a move the engine rejects": rejected} {
		synctest.Test(t, func(t *testing.T) {
			r.Reason = strings.Repeat("because ", 100)
			decide := func(client.DecisionRequest, time.Duration) (*client.LLMDecisionResponse, error) { return &r, nil }
			tbl := testTable(t)
			tbl.floor.models = fakeModels{decide: decide}
			tbl.floor.pace = 1e-3
			if err := tbl.dealHand(); err != nil {
				t.Fatal(err)
			}
			rows := watchRows(t, tbl.floor.hub)
			tbl.playTurn("2026-11-13")
			end := time.Now()
			paused := waitsAfter(rows(tbl), end)[1:]
			if want := []time.Duration{tbl.floor.paced(minReasoning), tbl.floor.paced(postActionDelay)}; !slices.Equal(paused, want) {
				t.Errorf("%s: paused %v, want %v", name, paused, want)
			}
		})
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
