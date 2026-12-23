package main

import (
	"bytes"
	"encoding/json"
	"flag"
	"fmt"
	"log"
	"os"
	"strconv"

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

type example struct {
	Player string `json:"player"`
	Hand   string `json:"hand,omitempty"`
	N      int    `json:"n,omitempty"`
}

type hand struct {
	StartingStack int               `json:"startingStack"`
	Frames        []json.RawMessage `json:"frames"`
}

type examples struct {
	Picks []example       `json:"picks"`
	Hands map[string]hand `json:"hands"`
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

func generate(records []history.HandRecord, list []pick) ([]byte, error) {
	byID := map[string]history.HandRecord{}
	for _, r := range records {
		byID[r.HandID] = r
	}
	out := examples{Hands: map[string]hand{}}
	picked := map[string]example{}
	for _, p := range list {
		r, ok := byID[p.HandID]
		if !ok {
			return nil, fmt.Errorf("no record for hand %s", p.HandID)
		}
		if p.N < 1 || p.N > len(r.Actions) {
			return nil, fmt.Errorf("hand %s has no decision %d", p.HandID, p.N)
		}
		player := r.Actions[p.N-1].Player
		if _, dup := picked[player]; dup {
			return nil, fmt.Errorf("hand %s: %s already has a hand", p.HandID, player)
		}
		if r.Config.StartingStack == 0 {
			return nil, fmt.Errorf("hand %s has no starting stack", p.HandID)
		}
		frames, err := api.ReplayHand(r)
		if err != nil {
			return nil, err
		}
		number := strconv.Itoa(r.HandNumber)
		out.Hands[number] = hand{StartingStack: r.Config.StartingStack, Frames: frames}
		picked[player] = example{Player: player, Hand: number, N: p.N}
	}
	for _, name := range seated(records) {
		e, ok := picked[name]
		if !ok {
			e = example{Player: name}
		}
		delete(picked, name)
		out.Picks = append(out.Picks, e)
	}
	for _, e := range picked {
		return nil, fmt.Errorf("hand %s: %s has no seat", e.Hand, e.Player)
	}
	var buf bytes.Buffer
	enc := json.NewEncoder(&buf)
	enc.SetEscapeHTML(false)
	if err := enc.Encode(out); err != nil {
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
	out := flag.String("out", "../web/public/example-hands.json", "the file to write")
	flag.Parse()
	records, err := readRecords(*in)
	if err != nil {
		log.Fatal(err)
	}
	b, err := generate(records, picks)
	if err != nil {
		log.Fatal(err)
	}
	if err := os.WriteFile(*out, b, 0o644); err != nil {
		log.Fatal(err)
	}
	log.Printf("Wrote %s", *out)
}
