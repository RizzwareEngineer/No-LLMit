package history

import (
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

func readFixture(t *testing.T, name string) []HandRecord {
	t.Helper()
	f, err := os.Open("../../dataset/tests/fixtures/" + name)
	if err != nil {
		t.Fatal(err)
	}
	defer f.Close()
	hands, err := ReadHands(f)
	if err != nil {
		t.Fatal(err)
	}
	return hands
}

func TestReadHandsReadsSchemaOneAndTwo(t *testing.T) {
	old := readFixture(t, "repro_hands.jsonl")
	if len(old) != 2 || old[0].Schema != 1 || old[0].Actions[0].Parsed == nil || *old[0].Actions[0].LatencyMs != 0 || old[0].Actions[0].Attempts != nil || old[0].Actions[0].DecidedAt != nil {
		t.Fatalf("schema 1: %+v", old[0].Actions[0])
	}
	v2 := readFixture(t, "schema2/hands.jsonl")
	if len(v2) != 2 || v2[0].Schema != 2 || v2[0].Config.StartingStack != 1000 {
		t.Fatalf("schema 2: %+v", v2)
	}
	fallback := v2[0].Actions[2]
	if fallback.Parsed != nil || fallback.Status != "unparseable" || len(fallback.Attempts) != 2 || fallback.FallbackReason == nil || fallback.DecidedAt == nil {
		t.Errorf("fallback decision: %+v", fallback)
	}
	broken := v2[1].Actions[1]
	if broken.Status != "service_error" || broken.LatencyMs != nil || broken.Error == nil || len(broken.Attempts) != 0 {
		t.Errorf("service error: %+v", broken)
	}
	for _, h := range v2 {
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
