package store

import (
	"bytes"
	"fmt"
	"log"
	"net/http"
	"net/http/httptest"
	"regexp"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/rizzwareengineer/no-LLMit/engine/history"
)

func collect(load func(EachHand) error) ([]history.HandRecord, error) {
	var out []history.HandRecord
	err := load(func(h history.HandRecord) { out = append(out, h) })
	return out, err
}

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

	hands, err := collect(func(each EachHand) error {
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

func TestLoadSupabaseHandsPagesByStartAndHandIDWithASmallRowCap(t *testing.T) {
	const total, cap = 1201, 500
	at := func(i int) string { return fmt.Sprintf("2026-11-01T00:00:%02d.5+00:00", i/50) }
	keyset := regexp.MustCompile(`^\(started_at\.gt\."([^"]*)",and\(started_at\.eq\."([^"]*)",hand_id\.gt\."([^"]*)"\)\)$`)
	var filters []string
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		q := r.URL.Query()
		filters = append(filters, q.Get("or"))
		limit, _ := strconv.Atoi(q.Get("limit"))
		if q.Get("select") != "hand_id,started_at,doc" || q.Get("order") != "started_at,hand_id" || r.Header.Get("Range") != "" || q.Get("created_at") != "gte.2026-11-10T01:56:46.280093Z" {
			t.Errorf("select %q, order %q, range %q, created_at %q", q.Get("select"), q.Get("order"), r.Header.Get("Range"), q.Get("created_at"))
		}
		var afterAt, afterID string
		if f := q.Get("or"); f != "" {
			m := keyset.FindStringSubmatch(f)
			if m == nil || m[1] != m[2] {
				t.Fatalf("keyset filter %q", f)
			}
			afterAt, afterID = m[1], m[3]
		}
		rows := []string{}
		for i := 0; i < total && len(rows) < min(cap, limit); i++ {
			id := fmt.Sprintf("h%04d", i)
			if afterAt != "" && (at(i) < afterAt || at(i) == afterAt && id <= afterID) {
				continue
			}
			rows = append(rows, fmt.Sprintf(`{"hand_id":%q,"started_at":%q,"doc":{"schema":%d,"hand_id":%q}}`, id, at(i), history.Schema, id))
		}
		w.Write([]byte("[" + strings.Join(rows, ",") + "]"))
	}))
	defer srv.Close()

	var hands []history.HandRecord
	since := time.Date(2026, 11, 9, 20, 56, 46, 280093000, time.FixedZone("EST", -5*3600))
	err := Open(Config{SupabaseURL: srv.URL, SupabaseKey: "k"}).Loader.LoadNew(since, func(h history.HandRecord) { hands = append(hands, h) })
	if err != nil || len(hands) != total {
		t.Fatalf("%d hands, %v", len(hands), err)
	}
	for i, h := range hands {
		if h.HandID != fmt.Sprintf("h%04d", i) {
			t.Fatalf("hand %d is %s", i, h.HandID)
		}
	}
	if len(filters) != 4 || filters[0] != "" || filters[1] != `(started_at.gt."2026-11-01T00:00:09.5+00:00",and(started_at.eq."2026-11-01T00:00:09.5+00:00",hand_id.gt."h0499"))` {
		t.Errorf("filters %q", filters)
	}
}
