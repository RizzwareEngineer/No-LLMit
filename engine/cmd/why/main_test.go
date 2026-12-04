package main

import (
	"bytes"
	"encoding/json"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
)

const shipped = "../../../web/public/why"

func TestShippedFilesMatchTheGenerator(t *testing.T) {
	records, err := readRecords("../../history/testdata/why_hands.jsonl")
	if err != nil {
		t.Fatal(err)
	}
	files, err := generate(records, picks)
	if err != nil {
		t.Fatal(err)
	}
	entries, err := os.ReadDir(shipped)
	if err != nil {
		t.Fatal(err)
	}
	var names []string
	for _, e := range entries {
		names = append(names, e.Name())
	}
	var want []string
	for name := range files {
		want = append(want, name)
	}
	slices.Sort(want)
	if !slices.Equal(names, want) {
		t.Fatalf("web/public/why holds %v, the generator writes %v", names, want)
	}
	for name, b := range files {
		got, err := os.ReadFile(filepath.Join(shipped, name))
		if err != nil {
			t.Fatal(err)
		}
		if !bytes.Equal(got, b) {
			t.Fatalf("web/public/why/%s differs from the generator: run `cd engine && go run ./cmd/why`", name)
		}
	}
}

func TestIndexListsOneHandPerPickInOrder(t *testing.T) {
	records, err := readRecords("../../history/testdata/why_hands.jsonl")
	if err != nil {
		t.Fatal(err)
	}
	files, err := generate(records, picks)
	if err != nil {
		t.Fatal(err)
	}
	var index []indexEntry
	if err := json.Unmarshal(files["index.json"], &index); err != nil {
		t.Fatal(err)
	}
	var empty []string
	for _, e := range index {
		if e.File == "" {
			empty = append(empty, e.Player)
		}
	}
	if !slices.Equal(empty, []string{"DeepSeek V4 Flash", "Qwen 3.7 Flash"}) {
		t.Fatalf("models without a hand %v", empty)
	}
	if len(files) != len(picks)+1 {
		t.Fatalf("%d files", len(files))
	}
	for _, e := range index {
		if e.File == "" {
			continue
		}
		var h struct {
			Starting  int `json:"startingStack"`
			Decisions []struct {
				N        int    `json:"n"`
				Player   string `json:"player"`
				Featured bool   `json:"featured"`
			} `json:"decisions"`
		}
		if err := json.Unmarshal(files[e.File], &h); err != nil {
			t.Fatal(err)
		}
		if h.Starting != 2000 {
			t.Fatalf("%s: starting stack %d, the rebought seats say 2000", e.File, h.Starting)
		}
		featured := 0
		for _, d := range h.Decisions {
			if d.Featured {
				featured++
				if d.N != e.N || d.Player != e.Player {
					t.Fatalf("%s: featured decision %d by %s, the index says %d by %s", e.File, d.N, d.Player, e.N, e.Player)
				}
			}
		}
		if featured != 1 {
			t.Fatalf("%s: %d featured decisions", e.File, featured)
		}
	}
}

func TestGenerateFailsLoudly(t *testing.T) {
	records, err := readRecords("../../history/testdata/why_hands.jsonl")
	if err != nil {
		t.Fatal(err)
	}
	for name, list := range map[string][]pick{
		"missing":         {{"tbl_nope", 1}},
		"twice":           {picks[0], picks[0]},
		"bad record":      {{"tbl_048a61-000004", 1}},
		"no such n":       {{"tbl_048a61-000029", 99}},
		"one model twice": {{"tbl_048a61-000029", 16}, {"tbl_048a61-000031", 5}},
	} {
		if _, err := generate(records, list); err == nil {
			t.Fatalf("%s: generated", name)
		} else if !strings.Contains(err.Error(), "hand") {
			t.Fatalf("%s: %v", name, err)
		}
	}
}

func TestRebuyStackComesFromReboughtSeats(t *testing.T) {
	records, err := readRecords("../../history/testdata/why_hands.jsonl")
	if err != nil {
		t.Fatal(err)
	}
	if got := rebuyStack(records, "tbl_none"); got != 0 {
		t.Fatalf("unknown table gives %d", got)
	}
	mixed := slices.Clone(records)
	for i, r := range mixed {
		for j, s := range r.Seats {
			if s.Rebought {
				seats := slices.Clone(r.Seats)
				seats[j].StackStart = 1500
				mixed[i].Seats = seats
				if got := rebuyStack(mixed, "tbl_048a61"); got != 0 {
					t.Fatalf("two rebuy sizes give %d", got)
				}
				return
			}
		}
	}
	t.Fatal("no rebought seat in the records")
}
