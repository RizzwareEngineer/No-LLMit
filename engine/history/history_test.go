package history

import (
	"encoding/json"
	"os"
	"strings"
	"testing"
)

func TestReadHandsSkipsAnUnreadableLine(t *testing.T) {
	in := `{"hand_id":"a"}` + "\n\n" + `{"hand_id":"b"}` + "\n" + `{"schema":1,"hand_id":"x`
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
	if hands[0].Schema != SchemaV3 || hands[0].Config.StartingStack != 1000 || hands[0].TableKey != "5-10-100bb" {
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

func TestReadHandsSkipsASchemaItDoesNotKnow(t *testing.T) {
	in := `{"schema":2,"hand_id":"a"}` + "\n" + `{"schema":3,"hand_id":"b"}` + "\n" + `{"schema":4,"hand_id":"c"}`
	hands, err := ReadHands(strings.NewReader(in))
	if err != nil || len(hands) != 2 || hands[0].HandID != "a" || hands[1].HandID != "b" {
		t.Errorf("%+v %v", hands, err)
	}
}
