package api

import (
	"bytes"
	"fmt"
	"log"
	"strings"
	"testing"
)

func TestADatabasePageRefusesUnreadableHandsAndKeepsTheHandsBeside(t *testing.T) {
	var logged bytes.Buffer
	before := log.Writer()
	log.SetOutput(&logged)
	t.Cleanup(func() { log.SetOutput(before) })
	var rows []string
	for i, doc := range []string{
		`{"schema":3,"hand_id":"first"}`, `{"schema":2,"hand_id":"old"}`, `{"schema":4,"hand_id":"new"}`,
		`{"schema":3,"hand_id":"kept"}`, `{"hand_id":"bare"}`,
		`{"schema":3,"hand_id":"partial","seats":[{"seat":0},{"seat":4}],"aiev":{"0":2.5}}`,
	} {
		rows = append(rows, fmt.Sprintf(`{"started_at":"2026-12-01T00:00:0%dZ","doc":%s}`, i, doc))
	}

	hands, err := collect(func(each eachHand) error {
		n, lastID, lastAt, err := readHandPage(strings.NewReader("["+strings.Join(rows, ",")+"]"), each)
		if n != 6 || lastID != "partial" || lastAt != "2026-12-01T00:00:05Z" {
			t.Errorf("page read %d rows ending at %s %s, want 6 ending at partial", n, lastID, lastAt)
		}
		return err
	})
	if err != nil || len(hands) != 2 || hands[0].HandID != "first" || hands[1].HandID != "kept" {
		t.Fatalf("passed on %+v, %v; want only the two readable hands", hands, err)
	}
	for _, want := range []string{"hand old has schema 2", "hand new has schema 4", "hand bare has schema 0", "hand partial has no all-in EV for seat 4"} {
		if !strings.Contains(logged.String(), "!!! Skipping unreadable hand: "+want) {
			t.Errorf("logged %q, want the skip: %s", logged.String(), want)
		}
	}
}
