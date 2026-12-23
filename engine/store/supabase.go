package store

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"log"
	"net/http"
	"net/url"
	"strings"
	"time"

	"github.com/rizzwareengineer/no-LLMit/engine/history"
)

type supabase struct {
	url, key string
	http     *http.Client
}

func (s supabase) do(ctx context.Context, method, path string, body []byte, prefer string) (*http.Response, error) {
	req, err := http.NewRequestWithContext(ctx, method, s.url+path, bytes.NewReader(body))
	if err != nil {
		return nil, err
	}
	req.Header.Set("apikey", s.key)
	req.Header.Set("Authorization", "Bearer "+s.key)
	if body != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	if prefer != "" {
		req.Header.Set("Prefer", prefer)
	}
	return s.http.Do(req)
}

func failure(resp *http.Response) error {
	if resp.StatusCode < 300 {
		return nil
	}
	msg, _ := io.ReadAll(io.LimitReader(resp.Body, 500))
	return fmt.Errorf("status %d: %s", resp.StatusCode, msg)
}

type supabaseHands struct{ saving, loading supabase }

func (s supabaseHands) Save(h *Hand) error {
	if h.Record.Config.Provider == "mock" {
		return ErrMockHand
	}
	body, err := json.Marshal(map[string]any{
		"p_hand":          h.Record,
		"p_prompts":       h.Prompts,
		"p_system_prompt": h.SystemPrompt,
		"p_settings":      h.Settings,
	})
	if err != nil {
		return err
	}
	resp, err := s.saving.do(context.Background(), "POST", "/rest/v1/rpc/save_hand", body, "")
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	return failure(resp)
}

const supabasePage = 1000

func (s supabaseHands) LoadAll(each EachHand) error { return s.LoadNew(time.Time{}, each) }

func (s supabaseHands) LoadNew(since time.Time, each EachHand) error {
	query := "/rest/v1/hands?select=hand_id,started_at,doc&order=started_at,hand_id&limit=" + fmt.Sprint(supabasePage)
	if !since.IsZero() {
		query += "&created_at=gte." + url.QueryEscape(since.UTC().Format(time.RFC3339Nano))
	}
	after := ""
	for {
		resp, err := s.loading.do(context.Background(), "GET", query+after, nil, "")
		if err != nil {
			return err
		}
		if err := failure(resp); err != nil {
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

func readHandPage(r io.Reader, each EachHand) (n int, lastID, lastAt string, err error) {
	dec := json.NewDecoder(r)
	if _, err := dec.Token(); err != nil {
		return 0, "", "", err
	}
	for dec.More() {
		var row struct {
			HandID    string          `json:"hand_id"`
			StartedAt string          `json:"started_at"`
			Doc       json.RawMessage `json:"doc"`
		}
		if err := dec.Decode(&row); err != nil {
			return n, lastID, lastAt, err
		}
		n, lastID, lastAt = n+1, row.HandID, row.StartedAt
		h, err := history.ReadHand(row.Doc)
		if err != nil {
			log.Printf("!!! Skipping unreadable hand %s: %v", row.HandID, err)
			continue
		}
		each(h)
	}
	return n, lastID, lastAt, nil
}
