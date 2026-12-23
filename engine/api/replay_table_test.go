package api

import (
	"context"
	"reflect"
	"sync"
	"testing"
	"testing/synctest"
	"time"

	"github.com/rizzwareengineer/no-LLMit/engine/client"
	"github.com/rizzwareengineer/no-LLMit/engine/game"
	"github.com/rizzwareengineer/no-LLMit/engine/history"
)

type tableWatch struct {
	t    *testing.T
	tbl  *Table
	mu   sync.Mutex
	seen uint64
	rows []TablePayload
}

func (w *tableWatch) look() {
	w.mu.Lock()
	defer w.mu.Unlock()
	seq := w.tbl.floor.hub.since(0, false, true).seq
	switch seq - w.seen {
	case 0:
		return
	case 1:
	default:
		w.t.Errorf("%d rows went by unseen", seq-w.seen-1)
	}
	w.seen = seq
	w.rows = append(w.rows, shownRow(w.t, w.tbl.floor.hub, w.tbl.cfg.key()))
}

func withoutTimesPromptsAndReplies(rows []TablePayload) []TablePayload {
	out := make([]TablePayload, len(rows))
	for i, row := range rows {
		row.State.GameStartTime, row.State.NextHandAt, row.State.Pace = "", 0, 0
		row.State.Players = append([]PlayerStatePayload{}, row.State.Players...)
		for seat := range row.State.Players {
			row.State.Players[seat].Winnings -= rows[0].State.Players[seat].Winnings
		}
		if row.Turn != nil {
			turn := *row.Turn
			turn.StartedAt, turn.Prompt, turn.LegalActions, turn.ToCall = 0, "", nil, nil
			if turn.Move != nil {
				said := *turn.Move
				said.At, said.Replies, said.Parsed = 0, nil, nil
				turn.Move = &said
			}
			row.Turn = &turn
		}
		out[i] = row
	}
	return out
}

func TestReplayHandGivesTheStatesTheTablePublished(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		flopped := func(moves ...client.LLMDecisionResponse) []client.LLMDecisionResponse {
			return append([]client.LLMDecisionResponse{move("RAISE", 30), move("FOLD", 0), move("CALL", 0)}, moves...)
		}
		checked := []client.LLMDecisionResponse{move("CHECK", 0), move("CHECK", 0)}
		hands := []struct {
			name   string
			script []client.LLMDecisionResponse
			board  int
		}{
			{"a fold before the flop", []client.LLMDecisionResponse{move("RAISE", 30), move("FOLD", 0), move("FOLD", 0)}, 0},
			{"a showdown", append(flopped(checked...), append(checked, checked...)...), 5},
			{"an all-in on the flop", flopped(move("ALL_IN", 0), move("CALL", 0)), 5},
			{"a decision with a fallback", []client.LLMDecisionResponse{missed(history.StatusIllegal, "RAISE", 12), move("CALL", 0), missed(history.StatusUnparseable, "", 0),
				move("RAISE", 20), missed(history.StatusTimeout, "", 0)}, 3},
		}

		tbl := testTable(t)
		watch := &tableWatch{t: t, tbl: tbl}
		kept := &keptSaver{}
		tbl.floor.saver, tbl.floor.pace, tbl.floor.lineup.TurnBudget = kept, 1e-6, client.DefaultTurnBudget
		tbl.gs = game.NewGame(game.GameConfig{PlayerNames: abc, StartingStack: 1000, Stakes: game.Stakes{SmallBlind: 5, BigBlind: 10}, Seed: 3})
		atEveryWait(t, tbl.floor.hub, watch.look)
		var script []client.LLMDecisionResponse
		render := func(client.DecisionRequest) (string, error) { watch.look(); return "Blinds 5/10.", nil }
		decide := func(client.DecisionRequest, time.Duration) (*client.LLMDecisionResponse, error) {
			watch.look()
			if len(script) == 0 {
				t.Fatal("script ran out")
			}
			r := script[0]
			script = script[1:]
			return &r, nil
		}
		tbl.floor.models = fakeModels{decide: decide, render: render}

		for i, h := range hands {
			watch.rows, script = nil, h.script
			tbl.playHand(context.Background())
			watch.look()
			if len(script) != 0 || len(kept.hands) != i+1 {
				t.Fatalf("%s: %d replies left, %d hands saved", h.name, len(script), len(kept.hands))
			}
			rec := cloneRecord(t, kept.hands[i].Record)
			if len(rec.Board) != h.board {
				t.Errorf("%s: the board is %v, want %d cards", h.name, rec.Board, h.board)
			}
			got, want := withoutTimesPromptsAndReplies(replayed(t, rec)), withoutTimesPromptsAndReplies(watch.rows)
			if len(got) != len(want) || len(got) < 3*len(h.script)+1 {
				t.Fatalf("%s: %d states replayed, %d published over %d decisions", h.name, len(got), len(want), len(h.script))
			}
			for n := range want {
				if !reflect.DeepEqual(got[n], want[n]) {
					t.Fatalf("%s, state %d:\nreplayed  %+v\npublished %+v", h.name, n+1, got[n], want[n])
				}
			}
		}
	})
}
