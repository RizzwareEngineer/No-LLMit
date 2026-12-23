package api

import (
	"encoding/json"
	"fmt"
	"slices"
	"strings"
	"testing"

	"github.com/rizzwareengineer/no-LLMit/engine/client"
	"github.com/rizzwareengineer/no-LLMit/engine/game"
	"github.com/rizzwareengineer/no-LLMit/engine/history"
)

var abc = []string{"A", "B", "C"}

func playTable(t *testing.T, names []string, stacks []int, holes [][]string, board []string, script []client.LLMDecisionResponse) (history.HandRecord, []history.HandPrompt) {
	t.Helper()
	gs := game.NewGame(game.GameConfig{
		PlayerNames:   names,
		StartingStack: 2000,
		Stakes:        game.Stakes{SmallBlind: 5, BigBlind: 10},
	})
	if err := gs.StartHand(); err != nil {
		t.Fatal(err)
	}
	for i, h := range holes {
		gs.Players[i].HoleCards = mustCards(t, h)
	}
	for i, st := range stacks {
		gs.Players[i].Stack = st - gs.Players[i].TotalBetThisHand
	}
	setBoard := func(n int) {
		if board != nil {
			gs.CommunityCards = append(mustCards(t, board[:n]), gs.CommunityCards[n:]...)
		}
	}
	rec := newHandRecorder(gs, "tbl_test", "", nil)

	ask := func() (*client.LLMDecisionResponse, error) {
		if len(script) == 0 {
			t.Fatal("script ran out")
		}
		reply := script[0]
		script = script[1:]
		idx := gs.CurrentPlayerIdx
		reply.Provider, reply.PromptVersion = "test", "v1"
		reply.Attempts = answeredBy("model-"+gs.Players[idx].Name, reply.Attempts)
		reply.Prompt = fmt.Sprintf("You are Player %d (%s).\n\nLegal actions:\n- FOLD", idx+1, gs.PositionName(idx))
		return &reply, nil
	}
	for len(script) > 0 {
		if gs.IsHandComplete() {
			t.Fatal("script is longer than the hand")
		}
		legal := buildLLMValidActions(gs)
		rec.beginDecision(gs, legal)

		turn := decideLLMTurn(gs, ask)
		*gs = *turn.next
		rec.endDecision(turn)

		for gs.NeedToAdvanceStreet() {
			gs.AdvanceStreet()
			setBoard(len(gs.CommunityCards))
		}
	}
	if !gs.IsHandComplete() {
		t.Fatal("hand did not finish")
	}
	return rec.finish(gs)
}

func mustCards(t *testing.T, ss []string) []game.Card {
	t.Helper()
	var cs []game.Card
	for _, s := range ss {
		c, err := game.ParseCard(s)
		if err != nil {
			t.Fatal(err)
		}
		cs = append(cs, c)
	}
	return cs
}

func reply(action string, amount int) client.LLMDecisionResponse {
	return client.LLMDecisionResponse{Action: action, Amount: amount, Reason: "because", Status: "ok",
		Attempts: []client.Attempt{attempt(1, "ACTION: "+action, "", "", nil)}}
}

func answeredBy(model string, attempts []client.Attempt) []client.Attempt {
	named := slices.Clone(attempts)
	for i := range named {
		if named[i].Raw != nil {
			named[i].Model = &model
		}
	}
	return named
}

func netSum(r history.HandRecord) int {
	sum := 0
	for _, n := range r.Result.Net {
		sum += n
	}
	return sum
}

func TestHandRecordListsTheShowdownOnlyWhenTheHandWentToOne(t *testing.T) {
	record, prompts := playTable(t, abc, nil, nil, nil, []client.LLMDecisionResponse{
		reply("RAISE", 30), reply("CALL", 0), reply("CALL", 0),
		reply("CHECK", 0), reply("RAISE", 40), reply("CALL", 0), reply("FOLD", 0),
		reply("CHECK", 0), reply("CHECK", 0),
		reply("CHECK", 0), reply("CHECK", 0),
	})

	if len(record.Actions) != 11 || len(prompts) != 11 {
		t.Fatalf("want 11 actions and prompts, got %d and %d", len(record.Actions), len(prompts))
	}
	streets := map[string]int{}
	for i, a := range record.Actions {
		streets[a.Street]++
		if a.N != i+1 || a.PromptID != prompts[i].PromptID || a.Status != "ok" {
			t.Errorf("action %d: n=%d prompt_id=%s status=%s", i+1, a.N, a.PromptID, a.Status)
		}
		if !strings.Contains(prompts[i].Prompt, fmt.Sprintf("You are Player %d", a.Seat+1)) || prompts[i].RawReply == "" {
			t.Errorf("action %d: prompt or reply missing", i+1)
		}
	}
	if streets["preflop"] != 3 || streets["flop"] != 4 || streets["turn"] != 2 || streets["river"] != 2 {
		t.Errorf("actions per street: %v", streets)
	}

	if got := record.Actions[0].Applied; got != (history.AppliedAction{Type: "RAISE", Amount: 30}) {
		t.Errorf("preflop open: %+v", got)
	}
	if got := record.Actions[1].Applied; got != (history.AppliedAction{Type: "CALL", Amount: 25}) {
		t.Errorf("small blind call: %+v", got)
	}
	if got := record.Actions[4].Applied; got != (history.AppliedAction{Type: "BET", Amount: 40}) {
		t.Errorf("flop bet should be recorded as BET: %+v", got)
	}
	if a := record.Actions[4]; a.PotBefore != 90 || a.ToCall != 0 || a.StackBefore != 1970 {
		t.Errorf("flop bet situation: pot %d, to call %d, stack %d", a.PotBefore, a.ToCall, a.StackBefore)
	}

	if len(record.Seats) != 3 || len(record.Deck) != 52 || len(record.Board) != 5 {
		t.Errorf("seats %d, deck %d, board %d", len(record.Seats), len(record.Deck), len(record.Board))
	}
	for _, s := range record.Seats {
		if len(s.HoleCards) != 2 || s.StackStart != 2000 || s.Model != "model-"+s.Name {
			t.Errorf("seat %+v", s)
		}
	}
	if len(record.Result.Showdown) != 2 {
		t.Errorf("two players reached showdown, got %d", len(record.Result.Showdown))
	}
	potTotal := 0
	for _, p := range record.Result.Pots {
		potTotal += p.Amount
	}
	if potTotal != 170 {
		t.Errorf("pots should total 170, got %d", potTotal)
	}
	if netSum(record) != 0 {
		t.Errorf("net should sum to zero: %v", record.Result.Net)
	}
	if record.Config.Provider != "test" || record.Config.PromptVersion != "v1" || record.HandID != "tbl_test-000001" {
		t.Errorf("config %+v, id %s", record.Config, record.HandID)
	}

	doc, _ := json.Marshal(record)
	if strings.Contains(string(doc), "Legal actions:") {
		t.Error("hand record should not contain prompt text")
	}

	folded, _ := playTable(t, abc, nil, nil, nil, []client.LLMDecisionResponse{reply("RAISE", 30), reply("FOLD", 0), reply("FOLD", 0)})
	if len(folded.Result.Pots) != 1 || len(folded.Result.Showdown) != 0 {
		t.Errorf("hand won by folds: pots %+v, showdown %+v; want one pot and no showdown", folded.Result.Pots, folded.Result.Showdown)
	}
}

func missed(status, action string, amount int) client.LLMDecisionResponse {
	r := reply(action, amount)
	r.Status, r.Attempts = status, append(r.Attempts, askedAgain("Your reply was invalid: ...", attempt(2, "ACTION: "+action, "", "", nil)))
	return r
}

func askedAgain(question string, second client.Attempt) client.Attempt {
	second.RetryPrompt = question
	return second
}
