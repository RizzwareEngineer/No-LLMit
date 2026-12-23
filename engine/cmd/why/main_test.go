package main

import (
	"bytes"
	"encoding/json"
	"os"
	"slices"
	"strings"
	"testing"

	"github.com/rizzwareengineer/no-LLMit/engine/api"
	"github.com/rizzwareengineer/no-LLMit/engine/history"
)

const shipped = "../../../web/public/why-hands.json"

func generated(t *testing.T) []byte {
	t.Helper()
	records, err := readRecords("../../history/testdata/why_hands.jsonl")
	if err != nil {
		t.Fatal(err)
	}
	b, err := generate(records, picks)
	if err != nil {
		t.Fatal(err)
	}
	return b
}

func TestShippedFilesMatchTheGenerator(t *testing.T) {
	got, err := os.ReadFile(shipped)
	if err != nil {
		t.Fatal(err)
	}
	if !bytes.Equal(got, generated(t)) {
		t.Fatal("web/public/why-hands.json differs from the generator: run `cd engine && go run ./cmd/why`")
	}
}

func TestEveryPickNamesADecisionOfItsPlayer(t *testing.T) {
	var file struct {
		Picks []example                     `json:"picks"`
		Hands map[string][]api.TablePayload `json:"hands"`
	}
	if err := json.Unmarshal(generated(t), &file); err != nil {
		t.Fatal(err)
	}
	var empty []string
	used := map[string]bool{}
	for _, e := range file.Picks {
		if e.Hand == "" {
			empty = append(empty, e.Player)
			continue
		}
		used[e.Hand] = true
		h := file.Hands[e.Hand]
		var by []string
		for _, row := range h {
			if row.StartingStack != 2000 {
				t.Errorf("hand %s: starting stack %d, the record says 2000", e.Hand, row.StartingStack)
			}
			if turn := row.Turn; turn != nil && turn.Turn == e.N && turn.Move != nil && !turn.Applied {
				by = append(by, turn.PlayerName)
			}
		}
		if !slices.Equal(by, []string{e.Player}) {
			t.Errorf("hand %s decision %d is by %v, the pick says %s", e.Hand, e.N, by, e.Player)
		}
	}
	if !slices.Equal(empty, []string{"DeepSeek V4 Flash", "Qwen 3.7 Flash"}) {
		t.Errorf("models without a hand %v", empty)
	}
	if len(file.Picks)-len(empty) != len(picks) || len(used) != 6 || len(file.Hands) != len(used) {
		t.Errorf("%d picks in %d hands, the file holds %d hands", len(file.Picks)-len(empty), len(used), len(file.Hands))
	}
}

func TestGenerateFailsLoudly(t *testing.T) {
	const hand = "tbl_048a61-000029"
	for name, c := range map[string]struct {
		list   []pick
		change func(*history.HandRecord)
		want   string
	}{
		"missing":           {list: []pick{{"tbl_nope", 1}}, want: "no record for hand tbl_nope"},
		"twice":             {list: []pick{{hand, 3}, {hand, 3}}, want: "already has a hand"},
		"no such n":         {list: []pick{{hand, 99}}, want: "has no decision 99"},
		"n is zero":         {list: []pick{{hand, 0}}, want: "has no decision 0"},
		"one model twice":   {list: []pick{{hand, 16}, {"tbl_048a61-000031", 5}}, want: "already has a hand"},
		"bad record":        {list: []pick{{hand, 3}}, change: func(r *history.HandRecord) { r.Result.Net["8"]++ }, want: "the net per seat"},
		"no starting stack": {list: []pick{{hand, 3}}, change: func(r *history.HandRecord) { r.Config.StartingStack = 0 }, want: "no starting stack"},
	} {
		records, err := readRecords("../../history/testdata/why_hands.jsonl")
		if err != nil {
			t.Fatal(err)
		}
		if c.change != nil {
			c.change(&records[slices.IndexFunc(records, func(r history.HandRecord) bool { return r.HandID == hand })])
		}
		if _, err := generate(records, c.list); err == nil {
			t.Fatalf("%s: generated", name)
		} else if !strings.Contains(err.Error(), c.want) {
			t.Fatalf("%s: %v", name, err)
		}
	}
}
