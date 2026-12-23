package api

import (
	"bytes"
	"fmt"
	"log"
	"strings"
	"testing"

	"github.com/rizzwareengineer/no-LLMit/engine/history"
)

func TestADatabasePageRefusesUnreadableHandsAndKeepsTheHandsBeside(t *testing.T) {
	var logged bytes.Buffer
	before := log.Writer()
	log.SetOutput(&logged)
	t.Cleanup(func() { log.SetOutput(before) })
	var rows []string
	for i, doc := range []string{
		`{"schema":4,"hand_id":"first"}`, `{"schema":3,"hand_id":"old"}`, `{"schema":5,"hand_id":"new"}`,
		`{"schema":"4","hand_id":"text"}`, `{"schema":4.5,"hand_id":"half"}`, `{"schema":4,"hand_id":"kept"}`, `{"hand_id":"bare"}`,
		`{"schema":4,"hand_id":"partial","seats":[{"seat":0},{"seat":4}],"result":{"net":{"0":0,"4":0}},"aiev":{"0":2.5}}`,
	} {
		rows = append(rows, fmt.Sprintf(`{"hand_id":"row %d","started_at":"2026-12-01T00:00:0%dZ","doc":%s}`, i, i, doc))
	}

	hands, err := collect(func(each eachHand) error {
		n, lastID, lastAt, err := readHandPage(strings.NewReader("["+strings.Join(rows, ",")+"]"), each)
		if n != 8 || lastID != "row 7" || lastAt != "2026-12-01T00:00:07Z" {
			t.Errorf("page read %d rows ending at %s %s, want 8 ending at row 7", n, lastID, lastAt)
		}
		return err
	})
	if err != nil || len(hands) != 2 || hands[0].HandID != "first" || hands[1].HandID != "kept" {
		t.Fatalf("passed on %+v, %v; want only the two readable hands", hands, err)
	}
	for _, want := range []string{"row 1: hand old has schema 3", "row 2: hand new has schema 5", "row 3: json: cannot unmarshal string", "row 4: json: cannot unmarshal number 4.5", "row 6: hand bare has schema 0", "row 7: hand partial has no all-in EV for seat 4"} {
		if !strings.Contains(logged.String(), "!!! Skipping unreadable hand "+want) {
			t.Errorf("logged %q, want the skip: %s", logged.String(), want)
		}
	}
}

func TestADatabasePageThatIsCutOffIsRefused(t *testing.T) {
	row := `{"hand_id":"row","started_at":"2026-12-01T00:00:00Z","doc":{"schema":4,"hand_id":"first"}}`
	for name, page := range map[string]string{"after the opening bracket": "[", "after a row": "[" + row, "after a comma": "[" + row + ","} {
		t.Run(name, func(t *testing.T) {
			if n, _, _, err := readHandPage(strings.NewReader(page), func(history.HandRecord) {}); err == nil {
				t.Errorf("page %q read as whole with %d rows", page, n)
			}
		})
	}
}
