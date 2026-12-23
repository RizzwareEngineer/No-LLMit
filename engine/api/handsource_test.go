package api

import (
	"bytes"
	"fmt"
	"log"
	"strings"
	"testing"
)

func TestADatabasePageRefusesEveryOtherSchemaAndKeepsTheHandsBeside(t *testing.T) {
	var logged bytes.Buffer
	before := log.Writer()
	log.SetOutput(&logged)
	t.Cleanup(func() { log.SetOutput(before) })
	var rows []string
	for i, doc := range []string{
		`{"schema":3,"hand_id":"first"}`, `{"schema":2,"hand_id":"old"}`, `{"schema":4,"hand_id":"new"}`,
		`{"schema":"3","hand_id":"text"}`, `{"schema":3.5,"hand_id":"half"}`, `{"schema":3,"hand_id":"kept"}`, `{"hand_id":"bare"}`,
	} {
		rows = append(rows, fmt.Sprintf(`{"hand_id":"row %d","started_at":"2026-12-01T00:00:0%dZ","doc":%s}`, i, i, doc))
	}

	hands, err := collect(func(each eachHand) error {
		n, lastID, lastAt, err := readHandPage(strings.NewReader("["+strings.Join(rows, ",")+"]"), each)
		if n != 7 || lastID != "row 6" || lastAt != "2026-12-01T00:00:06Z" {
			t.Errorf("page read %d rows ending at %s %s, want 7 ending at row 6", n, lastID, lastAt)
		}
		return err
	})
	if err != nil || len(hands) != 2 || hands[0].HandID != "first" || hands[1].HandID != "kept" {
		t.Fatalf("passed on %+v, %v; want only the two hands of schema 3", hands, err)
	}
	for _, want := range []string{"row 1: hand old has schema 2", "row 2: hand new has schema 4", "row 3: json: cannot unmarshal string", "row 4: json: cannot unmarshal number 3.5", "row 6: hand bare has schema 0"} {
		if !strings.Contains(logged.String(), "!!! Skipping unreadable hand "+want) {
			t.Errorf("logged %q, want the skip: %s", logged.String(), want)
		}
	}
}
