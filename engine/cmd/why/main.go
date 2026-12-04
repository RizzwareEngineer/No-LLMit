package main

import (
	"bytes"
	"encoding/json"
	"flag"
	"fmt"
	"log"
	"os"
	"path/filepath"
	"slices"

	"github.com/rizzwareengineer/no-LLMit/engine/api"
	"github.com/rizzwareengineer/no-LLMit/engine/history"
)

type pick struct {
	HandID string
	N      int
}

var picks = []pick{
	{"tbl_048a61-000029", 3},
	{"tbl_048a61-000081", 27},
	{"tbl_048a61-000112", 16},
	{"tbl_048a61-000071", 13},
	{"tbl_048a61-000029", 16},
	{"tbl_048a61-000053", 17},
	{"tbl_048a61-000031", 31},
}

type indexEntry struct {
	File   string `json:"file,omitempty"`
	Hand   int    `json:"hand,omitempty"`
	N      int    `json:"n,omitempty"`
	Player string `json:"player"`
}

func rebuyStack(records []history.HandRecord, table string) int {
	stack := 0
	for _, r := range records {
		if r.TableID != table {
			continue
		}
		if r.Config.StartingStack > 0 {
			return r.Config.StartingStack
		}
		for _, s := range r.Seats {
			if !s.Rebought {
				continue
			}
			if stack != 0 && stack != s.StackStart {
				return 0
			}
			stack = s.StackStart
		}
	}
	return stack
}

func seated(records []history.HandRecord) []string {
	var names []string
	for _, r := range records {
		for _, s := range r.Seats {
			for len(names) <= s.Seat {
				names = append(names, "")
			}
			if names[s.Seat] == "" {
				names[s.Seat] = s.Name
			}
		}
	}
	return names
}

func generate(records []history.HandRecord, list []pick) (map[string][]byte, error) {
	byID := map[string]history.HandRecord{}
	for _, r := range records {
		byID[r.HandID] = r
	}
	files := map[string][]byte{}
	picked := map[string]indexEntry{}
	for _, p := range list {
		r, ok := byID[p.HandID]
		if !ok {
			return nil, fmt.Errorf("no record for hand %s", p.HandID)
		}
		h, err := api.ReplayHand(r, p.N)
		if err != nil {
			return nil, err
		}
		if h.Starting == 0 {
			h.Starting = rebuyStack(records, r.TableID)
		}
		player := ""
		for _, d := range h.Decisions {
			if d.Featured {
				player = d.Player
			}
		}
		name := fmt.Sprintf("hand-%d.json", r.HandNumber)
		if slices.ContainsFunc(list, func(o pick) bool { return o.HandID == p.HandID && o.N != p.N }) {
			name = fmt.Sprintf("hand-%d-%d.json", r.HandNumber, p.N)
		}
		if _, dup := files[name]; dup {
			return nil, fmt.Errorf("hand %d decision %d is listed twice", r.HandNumber, p.N)
		}
		if _, dup := picked[player]; dup {
			return nil, fmt.Errorf("hand %d: %s already has a hand", r.HandNumber, player)
		}
		b, err := encode(h)
		if err != nil {
			return nil, err
		}
		files[name] = b
		picked[player] = indexEntry{File: name, Hand: r.HandNumber, N: p.N, Player: player}
	}
	var index []indexEntry
	for _, name := range seated(records) {
		e, ok := picked[name]
		if !ok {
			e = indexEntry{Player: name}
		}
		delete(picked, name)
		index = append(index, e)
	}
	for _, e := range picked {
		return nil, fmt.Errorf("hand %d: %s has no seat", e.Hand, e.Player)
	}
	b, err := encode(index)
	if err != nil {
		return nil, err
	}
	files["index.json"] = b
	return files, nil
}

func encode(v any) ([]byte, error) {
	var buf bytes.Buffer
	enc := json.NewEncoder(&buf)
	enc.SetEscapeHTML(false)
	if err := enc.Encode(v); err != nil {
		return nil, err
	}
	return buf.Bytes(), nil
}

func readRecords(path string) ([]history.HandRecord, error) {
	f, err := os.Open(path)
	if err != nil {
		return nil, err
	}
	defer f.Close()
	return history.ReadHands(f)
}

func main() {
	in := flag.String("in", "history/testdata/why_hands.jsonl", "the hand records")
	out := flag.String("out", "../web/public/why", "the folder to write")
	flag.Parse()
	records, err := readRecords(*in)
	if err != nil {
		log.Fatal(err)
	}
	files, err := generate(records, picks)
	if err != nil {
		log.Fatal(err)
	}
	if err := os.MkdirAll(*out, 0o755); err != nil {
		log.Fatal(err)
	}
	for name, b := range files {
		if err := os.WriteFile(filepath.Join(*out, name), b, 0o644); err != nil {
			log.Fatal(err)
		}
	}
	log.Printf("Wrote %d files to %s", len(files), *out)
}
