package history

import (
	"bytes"
	"encoding/json"
	"log"
	"os"
	"strings"
	"testing"
)

func TestReadHandsSkipsAnUnreadableLine(t *testing.T) {
	in := `{"schema":3,"hand_id":"a"}` + "\n\n" + `{"schema":3,"hand_id":"b"}` + "\n" + `{"schema":3,"hand_id":"x`
	hands, err := ReadHands(strings.NewReader(in))
	if err != nil || len(hands) != 2 || hands[0].HandID != "a" || hands[1].HandID != "b" {
		t.Errorf("%+v %v", hands, err)
	}
}

func readSaved(t *testing.T, name string) HandRecord {
	t.Helper()
	b, err := os.ReadFile("../api/testdata/records/" + name + ".json")
	if err != nil {
		t.Fatal(err)
	}
	var saved struct {
		Hand json.RawMessage `json:"p_hand"`
	}
	if err := json.Unmarshal(b, &saved); err != nil {
		t.Fatal(err)
	}
	h, err := ReadHand(saved.Hand)
	if err != nil {
		t.Fatal(err)
	}
	return h
}

func TestReadHandReadsWhatTheEngineSaves(t *testing.T) {
	hands := []HandRecord{readSaved(t, "a_second_try_and_an_unreadable_reply"), readSaved(t, "won_by_folds_after_a_service_error")}
	if hands[0].Schema != Schema || hands[0].Config.StartingStack != 1000 || hands[0].TableKey != "5-10-100bb" {
		t.Fatalf("%+v", hands[0])
	}
	fallback := hands[0].Actions[2]
	if fallback.Parsed != nil || fallback.Status != "unparseable" || len(fallback.Attempts) != 2 || fallback.FallbackReason == nil || fallback.DecidedAt == nil {
		t.Errorf("fallback decision: %+v", fallback)
	}
	broken := hands[1].Actions[1]
	if broken.Status != "service_error" || broken.LatencyMs != nil || broken.Error == nil || len(broken.Attempts) != 0 {
		t.Errorf("service error: %+v", broken)
	}
	if len(hands[1].Result.Uncalled) != 1 || hands[1].Result.Uncalled[0] != (UncalledRecord{Seat: 1, Amount: 20}) {
		t.Errorf("uncalled chips: %+v", hands[1].Result.Uncalled)
	}
	for _, h := range hands {
		sum := 0
		for _, n := range h.Result.Net {
			sum += n
		}
		if sum != 0 {
			t.Errorf("%s nets %v", h.HandID, h.Result.Net)
		}
	}
}

func TestReadHandsRefusesEveryOtherSchemaAndKeepsTheHandsBeside(t *testing.T) {
	var logged bytes.Buffer
	before := log.Writer()
	log.SetOutput(&logged)
	t.Cleanup(func() { log.SetOutput(before) })
	in := strings.Join([]string{
		`{"schema":3,"hand_id":"first"}`, `{"schema":2,"hand_id":"old"}`, `{"schema":4,"hand_id":"new"}`,
		`{"hand_id":"bare"}`, `{"schema":3,"hand_id":"last"}`,
	}, "\n")
	hands, err := ReadHands(strings.NewReader(in))
	if err != nil || len(hands) != 2 || hands[0].HandID != "first" || hands[1].HandID != "last" {
		t.Errorf("%+v %v", hands, err)
	}
	for _, want := range []string{
		"!!! Skipping unreadable hand on line 2: hand old has schema 2",
		"!!! Skipping unreadable hand on line 3: hand new has schema 4",
		"!!! Skipping unreadable hand on line 4: hand bare has schema 0",
	} {
		if !strings.Contains(logged.String(), want) {
			t.Errorf("logged %q, want %q", logged.String(), want)
		}
	}
}

func TestReadHandsRefusesAHandInWhichASeatHasNoNetOrNoAllInEV(t *testing.T) {
	var logged bytes.Buffer
	before := log.Writer()
	log.SetOutput(&logged)
	t.Cleanup(func() { log.SetOutput(before) })
	in := strings.Join([]string{
		`{"schema":3,"hand_id":"first","seats":[{"seat":0},{"seat":4}],"result":{"net":{"0":0,"4":0}},"aiev":{"0":0,"4":-2.5}}`,
		`{"schema":3,"hand_id":"without","seats":[{"seat":0},{"seat":4}],"result":{"net":{"0":0,"4":0}}}`,
		`{"schema":3,"hand_id":"partial","seats":[{"seat":0},{"seat":4}],"result":{"net":{"0":0,"4":0}},"aiev":{"0":2.5}}`,
		`{"schema":3,"hand_id":"netless","seats":[{"seat":0},{"seat":4}],"aiev":{"0":0,"4":0}}`,
		`{"schema":3,"hand_id":"short","seats":[{"seat":0},{"seat":4}],"result":{"net":{"0":0}},"aiev":{"0":0,"4":0}}`,
		`{"schema":3,"hand_id":"last","seats":[{"seat":0}],"result":{"net":{"0":0}},"aiev":{"0":0}}`,
	}, "\n")
	hands, err := ReadHands(strings.NewReader(in))
	if err != nil || len(hands) != 2 || hands[0].HandID != "first" || hands[0].AIEV[4] != -2.5 || hands[1].HandID != "last" {
		t.Errorf("%+v %v", hands, err)
	}
	for _, want := range []string{
		"!!! Skipping unreadable hand on line 2: hand without has no all-in EV for seat 0",
		"!!! Skipping unreadable hand on line 3: hand partial has no all-in EV for seat 4",
		"!!! Skipping unreadable hand on line 4: hand netless has no net for seat 0",
		"!!! Skipping unreadable hand on line 5: hand short has no net for seat 4",
	} {
		if !strings.Contains(logged.String(), want) {
			t.Errorf("logged %q, want %q", logged.String(), want)
		}
	}
}
