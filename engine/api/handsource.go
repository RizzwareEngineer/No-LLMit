package api

import (
	"bufio"
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"log"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"time"

	"github.com/rizzwareengineer/no-LLMit/engine/history"
)

type eachHand func(history.HandRecord)

type aievRow struct {
	HandID string             `json:"hand_id"`
	AIEV   map[string]float64 `json:"aiev"`
}

const aievFile = "aiev.jsonl"

type supabaseHands struct {
	base, key string
}

func (s *supabaseHands) load(since time.Time, each eachHand) error {
	return loadSupabaseHands(s.base, s.key, since, "hand_id,started_at,doc,aiev", each)
}

func (s *supabaseHands) keep(rows []aievRow) error {
	body, err := json.Marshal(map[string]any{"p_rows": rows})
	if err != nil {
		return err
	}
	resp, err := supabaseDo(context.Background(), &http.Client{Timeout: 30 * time.Second}, s.key, "POST", s.base+"/rest/v1/rpc/set_hands_aiev", body, "")
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	return supabaseFailed(resp)
}

const supabasePage = 1000

func loadSupabaseHands(base, key string, since time.Time, cols string, each eachHand) error {
	query := "/rest/v1/hands?select=" + cols + "&order=started_at,hand_id&limit=" + fmt.Sprint(supabasePage)
	if !since.IsZero() {
		query += "&created_at=gte." + url.QueryEscape(since.UTC().Format(time.RFC3339Nano))
	}
	client := &http.Client{Timeout: 60 * time.Second}
	after := ""
	for {
		resp, err := supabaseDo(context.Background(), client, key, "GET", base+query+after, nil, "")
		if err != nil {
			return err
		}
		if err := supabaseFailed(resp); err != nil {
			resp.Body.Close()
			return err
		}
		n, lastID, lastAt, err := readHandPage(resp.Body, each)
		resp.Body.Close()
		if err != nil {
			return err
		}
		if n == 0 {
			return nil
		}
		after = "&or=" + url.QueryEscape(fmt.Sprintf(`(started_at.gt.%s,and(started_at.eq.%s,hand_id.gt.%s))`, quoteValue(lastAt), quoteValue(lastAt), quoteValue(lastID)))
	}
}

func quoteValue(v string) string {
	return `"` + strings.NewReplacer(`\`, `\\`, `"`, `\"`).Replace(v) + `"`
}

func readHandPage(r io.Reader, each eachHand) (n int, lastID, lastAt string, err error) {
	dec := json.NewDecoder(r)
	if _, err := dec.Token(); err != nil {
		return 0, "", "", err
	}
	for dec.More() {
		var row struct {
			HandID    string             `json:"hand_id"`
			StartedAt string             `json:"started_at"`
			Doc       history.HandRecord `json:"doc"`
			AIEV      map[string]float64 `json:"aiev"`
		}
		if err := dec.Decode(&row); err != nil {
			return n, lastID, lastAt, err
		}
		if row.Doc.AIEV == nil {
			row.Doc.AIEV = row.AIEV
		}
		if row.HandID == "" {
			row.HandID = row.Doc.HandID
		}
		if row.StartedAt == "" {
			row.StartedAt = row.Doc.StartedAt.UTC().Format(time.RFC3339Nano)
		}
		n, lastID, lastAt = n+1, row.HandID, row.StartedAt
		if err := history.CheckSchema(row.Doc); err != nil {
			log.Printf("!!! Skipping unreadable hand: %v", err)
			continue
		}
		each(row.Doc)
	}
	return n, lastID, lastAt, nil
}

func loadHandDir(dir string, each eachHand) error {
	kept := map[string]map[string]float64{}
	f, err := os.Open(filepath.Join(dir, aievFile))
	if err != nil && !os.IsNotExist(err) {
		return err
	}
	if err == nil {
		scanner := bufio.NewScanner(f)
		scanner.Buffer(nil, 1<<20)
		for scanner.Scan() {
			var r aievRow
			if json.Unmarshal(scanner.Bytes(), &r) == nil && r.AIEV != nil {
				kept[r.HandID] = r.AIEV
			}
		}
		if err := scanner.Err(); err != nil {
			log.Printf("!!! Stats: reading %s: %v", aievFile, err)
		}
		f.Close()
	}
	return eachHandIn(filepath.Join(dir, "hands.jsonl"), func(h history.HandRecord) {
		if v := kept[h.HandID]; v != nil && h.AIEV == nil {
			h.AIEV = v
		}
		each(h)
	})
}

func keepAIEVFile(path string, rows []aievRow) error {
	var buf bytes.Buffer
	for _, r := range rows {
		line, err := json.Marshal(r)
		if err != nil {
			return err
		}
		buf.Write(append(line, '\n'))
	}
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		return err
	}
	f, err := os.OpenFile(path, os.O_APPEND|os.O_CREATE|os.O_WRONLY, 0o644)
	if err != nil {
		return err
	}
	defer f.Close()
	_, err = f.Write(buf.Bytes())
	return err
}

func eachHandIn(path string, each eachHand) error {
	f, err := os.Open(path)
	if os.IsNotExist(err) {
		return nil
	}
	if err != nil {
		return err
	}
	defer f.Close()
	return history.EachHand(f, each)
}

func loadHandFile(path string) ([]history.HandRecord, error) {
	var out []history.HandRecord
	err := eachHandIn(path, func(h history.HandRecord) { out = append(out, h) })
	return out, err
}
