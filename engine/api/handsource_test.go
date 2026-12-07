package api

import (
	"bytes"
	"log"
	"strings"
	"testing"

	"github.com/rizzwareengineer/no-LLMit/engine/history"
)

func TestSupabasePageSkipsAHandOfAnUnknownSchemaAndPagesPastIt(t *testing.T) {
	var logged bytes.Buffer
	before := log.Writer()
	log.SetOutput(&logged)
	t.Cleanup(func() { log.SetOutput(before) })
	page := `[{"hand_id":"new","started_at":"2026-12-01T00:00:00Z","doc":{"schema":3,"hand_id":"new"}},` +
		`{"hand_id":"old","started_at":"2026-12-01T00:00:01Z","doc":{"schema":2,"hand_id":"old"}}]`

	hands, err := collect(func(each eachHand) error {
		n, lastID, lastAt, err := readHandPage(strings.NewReader(page), each)
		if n != 2 || lastID != "old" || lastAt != "2026-12-01T00:00:01Z" {
			t.Errorf("page read %d rows ending at %s %s, want 2 ending at old", n, lastID, lastAt)
		}
		return err
	})
	if err != nil || len(hands) != 1 || hands[0].HandID != "old" || hands[0].Schema != history.SchemaV2 {
		t.Fatalf("passed on %+v, %v; want only the schema 2 hand", hands, err)
	}
	if !strings.Contains(logged.String(), "!!! Skipping unreadable hand") || !strings.Contains(logged.String(), "hand new has schema 3") {
		t.Errorf("logged %q, want the skip of hand new", logged.String())
	}
}
