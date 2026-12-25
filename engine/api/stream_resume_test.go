package api

import (
	"bufio"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"reflect"
	"slices"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/rizzwareengineer/no-LLMit/engine/store"
)

type sseClient struct {
	t    *testing.T
	resp *http.Response
	r    *bufio.Reader
}

func dial(t *testing.T, url, lastID string) *sseClient {
	t.Helper()
	req, _ := http.NewRequest("GET", url, nil)
	if lastID != "" {
		req.Header.Set("Last-Event-ID", lastID)
	}
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { resp.Body.Close() })
	return &sseClient{t, resp, bufio.NewReader(resp.Body)}
}

func (c *sseClient) next() sseBlock {
	c.t.Helper()
	b, err := readBlock(c.r)
	if err != nil {
		c.t.Fatal(err)
	}
	return parseBlock(c.t, b)
}

func statsBody(n int) []byte { return []byte(`{"models":[` + strconv.Itoa(n) + `]}`) }

func statsChangeBody(n int) json.RawMessage {
	return json.RawMessage(`{"changed":[` + strconv.Itoa(n) + `]}`)
}

func resumeHub(t *testing.T) (*hub, string) {
	h := newHub()
	h.publishStats(statsBody(1), json.RawMessage(statsBody(1)))
	h.publishTable("tbl_a", 0, handRow(1))
	h.publishTable("tbl_b", 1, handRow(1))
	srv := httptest.NewServer(http.HandlerFunc(h.handleStream))
	t.Cleanup(srv.Close)
	return h, srv.URL
}

func handsIn(b sseBlock) map[string]int {
	hands := map[string]int{}
	for key, row := range b.Tables {
		hands[key] = row.State.HandNumber
	}
	return hands
}

func TestAViewerWhoComesBackGetsTheNewestRowOfEachTableThatChangedAndOnlyTheStatisticsItMissed(t *testing.T) {
	for _, c := range []struct {
		name         string
		statsChanges int
		want         string
	}{
		{"no statistics missed", 0, ""},
		{"one change of the statistics missed", 1, string(statsChangeBody(2))},
		{"two changes of the statistics missed", 2, string(statsBody(3))},
	} {
		h, url := resumeHub(t)
		cl := dial(t, url, "")
		if first := cl.next(); !first.All || first.id != "" || !reflect.DeepEqual(handsIn(first), map[string]int{"tbl_a": 1, "tbl_b": 1}) {
			t.Fatalf("%s: first update %+v, want every table and no id before the statistics", c.name, first)
		}
		stats := cl.next()
		if string(stats.Stats) != string(statsBody(1)) || stats.id != strconv.FormatUint(h.base+3, 10) {
			t.Fatalf("%s: then %s with id %s, want the whole statistics with the id", c.name, stats.Stats, stats.id)
		}
		cl.resp.Body.Close()
		for n := range 100 {
			h.publishTable("tbl_a", 0, handRow(2+n))
		}
		for n := range c.statsChanges {
			h.publishStats(statsBody(2+n), statsChangeBody(2+n))
		}

		for how, again := range map[string]*sseClient{"the header": dial(t, url+"?lastEventId=7", stats.id), "the query": dial(t, url+"?lastEventId="+stats.id, "")} {
			back := again.next()
			if back.All || !reflect.DeepEqual(handsIn(back), map[string]int{"tbl_a": 101}) {
				t.Errorf("%s, resumed by %s: %+v, want only the newest row of the changed table", c.name, how, back)
			}
			last := back
			if c.want != "" {
				if back.id != "" {
					t.Errorf("%s: the tables carry the id %s though the statistics follow", c.name, back.id)
				}
				if last = again.next(); string(last.Stats) != c.want || last.Tables != nil {
					t.Errorf("%s: then %s, want %s", c.name, last.Stats, c.want)
				}
			}
			if want := strconv.FormatUint(h.base+h.seq, 10); last.id != want {
				t.Errorf("%s: the last block has the id %q, want %s", c.name, last.id, want)
			}
		}
	}
}

func TestAViewerDroppedBetweenTheTablesAndTheStatisticsGetsBothAgain(t *testing.T) {
	h, url := resumeHub(t)
	id := strconv.FormatUint(h.base+h.seq, 10)
	h.publishTable("tbl_b", 1, handRow(2))
	h.publishStats(statsBody(2), statsChangeBody(2))
	for range 2 {
		c := dial(t, url, id)
		if b := c.next(); b.id != "" || !reflect.DeepEqual(handsIn(b), map[string]int{"tbl_b": 2}) {
			t.Fatalf("%+v, want the changed table without an id", b)
		}
		c.resp.Body.Close()
	}
	c := dial(t, url, id)
	c.next()
	if b := c.next(); string(b.Stats) != string(statsChangeBody(2)) || b.id == "" {
		t.Errorf("then %s with id %q, want the change with the id", b.Stats, b.id)
	}
}

func TestAnUnknownPositionGetsEverythingAndTheNewestOneNothingButTheTime(t *testing.T) {
	h, url := resumeHub(t)
	for _, stale := range []string{"3", strconv.FormatUint(h.base-1000+3, 10), strconv.FormatUint(h.base+999, 10), "x"} {
		c := dial(t, url+"?lastEventId="+stale, "")
		if tables, stats := c.next(), c.next(); !tables.All || len(tables.Tables) != 2 || string(stats.Stats) != string(statsBody(1)) {
			t.Errorf("position %s: %+v then %s, want every table and the whole statistics", stale, tables, stats.Stats)
		}
		c.resp.Body.Close()
	}
	c := dial(t, url, strconv.FormatUint(h.base+h.seq, 10))
	if b := c.next(); b.All || len(b.Tables) != 0 || b.Now == 0 {
		t.Errorf("at the newest position: %+v, want no table", b)
	}
	h.publishTable("tbl_a", 0, handRow(2))
	if b := c.next(); b.All || !reflect.DeepEqual(handsIn(b), map[string]int{"tbl_a": 2}) {
		t.Errorf("then %+v, want the next change", b)
	}
}

func TestAViewerWhoComesBackMidTurnKnowsTheTimeReallyLeft(t *testing.T) {
	h, url := resumeHub(t)
	id := strconv.FormatUint(h.base+h.seq, 10)
	started := time.Now()
	row := handRow(1)
	row.Turn = &TurnPayload{Turn: 1, BudgetMs: 45000, StartedAt: started.UnixMilli()}
	h.publishTable("tbl_a", 0, row)
	done := handRow(1)
	done.State.NextHandAt = started.Add(7 * time.Second).UnixMilli()
	h.publishTable("tbl_b", 1, done)
	time.Sleep(300 * time.Millisecond)
	for name, lastID := range map[string]string{"back": id, "new": ""} {
		b := dial(t, url, lastID).next()
		if ran := b.Now - b.Tables["tbl_a"].Turn.StartedAt; ran < 300 || ran > 5000 {
			t.Errorf("a %s viewer sees a turn that ran %d ms, want the 300 it ran", name, ran)
		}
		if left := b.Tables["tbl_b"].State.NextHandAt - b.Now; left > 6700 || left < 2000 {
			t.Errorf("a %s viewer sees %d ms to the next hand, want the 6700 left", name, left)
		}
	}
}

func TestAChangeIsPackedOnceForEveryViewerAndTheTablesKeepTheirOrder(t *testing.T) {
	h := newHub()
	for _, i := range []int{2, 0, 3, 1} {
		h.publishTable(string(rune('z'-i)), i, handRow(i))
	}
	h.publishStats(statsBody(1), statsChangeBody(1))
	h.publishTable("y", 1, handRow(9))
	a, b := h.since(0, true, false), h.since(0, true, false)
	shared := 0
	for i := range a.parts {
		if &a.parts[i].packed[0] == &b.parts[i].packed[0] {
			shared++
		}
	}
	if shared != 5 {
		t.Errorf("two viewers share %d packed bodies, want the four tables and the statistics", shared)
	}
	plain := plainOf(a)
	order := []int{strings.Index(plain, `"z":{`), strings.Index(plain, `"y":{`), strings.Index(plain, `"x":{`), strings.Index(plain, `"w":{`)}
	if order[0] < 0 || !slices.IsSorted(order) {
		t.Errorf("tables at %v in %s, want the order of the tables", order, plain)
	}
}

func TestTheOldStreamAddressIsGone(t *testing.T) {
	srv := httptest.NewServer(NewServer(Config{}, nil, store.Store{}).routes())
	defer srv.Close()
	for path, want := range map[string]int{"/stream": http.StatusNotFound, "/live": http.StatusOK} {
		resp, err := http.Get(srv.URL + path)
		if err != nil {
			t.Fatal(err)
		}
		resp.Body.Close()
		if resp.StatusCode != want {
			t.Errorf("%s answers %d, want %d", path, resp.StatusCode, want)
		}
	}
}
