package stats

import (
	"bytes"
	"encoding/json"
	"os"
	"testing"

	"github.com/rizzwareengineer/no-LLMit/engine/history"
)

func allTestHands(t *testing.T) []history.HandRecord {
	t.Helper()
	var hands []history.HandRecord
	for _, p := range []string{"testdata/fixture_hands.jsonl", "../history/testdata/why_hands.jsonl"} {
		f, err := os.Open(p)
		if err != nil {
			t.Fatal(err)
		}
		h, err := history.ReadHands(f)
		f.Close()
		if err != nil {
			t.Fatal(err)
		}
		hands = append(hands, h...)
	}
	return hands
}

func statsOutput(t *testing.T, hands []history.HandRecord) []byte {
	t.Helper()
	s, tl := ComputeWithTimeline(hands)
	b, err := json.MarshalIndent(struct {
		Stats    Stats    `json:"stats"`
		Timeline Timeline `json:"timeline"`
	}{s, tl}, "", " ")
	if err != nil {
		t.Fatal(err)
	}
	return append(b, '\n')
}

func TestStatsOutputIsUnchangedByStoredAllInEV(t *testing.T) {
	worked := allTestHands(t)
	WarmAIEV(worked, -1)
	want := statsOutput(t, worked)

	hands := allTestHands(t)
	var buf bytes.Buffer
	for i := range hands {
		hands[i].AIEV = AIEV(hands[i])
		b, err := json.Marshal(hands[i])
		if err != nil {
			t.Fatal(err)
		}
		buf.Write(append(b, '\n'))
	}
	read, err := history.ReadHands(&buf)
	if err != nil {
		t.Fatal(err)
	}
	stored := 0
	for _, h := range read {
		if h.AIEV != nil {
			stored++
		}
	}
	if stored != 7 {
		t.Errorf("%d hands carry a stored all-in EV, want 7", stored)
	}
	if got := statsOutput(t, read); !bytes.Equal(got, want) {
		t.Errorf("stats from stored all-in EV differ from stats worked out in memory")
	}
}
