package api

import (
	"bytes"
	"cmp"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"

	"github.com/rizzwareengineer/no-LLMit/engine/client"
	"github.com/rizzwareengineer/no-LLMit/engine/history"
)

type savedHand struct {
	Record       history.HandRecord
	Prompts      []HandPrompt
	SystemPrompt string
	Settings     json.RawMessage
}

var fetchPromptInfo = client.GetPromptInfo

var errMockHand = errors.New("a hand played by the mock provider is not saved to Supabase")

type handSaver interface {
	save(h *savedHand) error
	describe() string
}

const (
	firstSaveWait = 2 * time.Second
	maxSaveWait   = 60 * time.Second
)

func supabaseEnv() (base, key string) {
	base, key = strings.TrimRight(os.Getenv("SUPABASE_URL"), "/"), os.Getenv("SUPABASE_SERVICE_KEY")
	if base == "" || key == "" {
		return "", ""
	}
	return base, key
}

func handDir() string {
	if dir := os.Getenv("HAND_LOG_DIR"); dir != "" {
		return dir
	}
	return "data"
}

func setSupabaseAuth(req *http.Request, key string) {
	req.Header.Set("apikey", key)
	req.Header.Set("Authorization", "Bearer "+key)
}

func supabaseDo(ctx context.Context, c *http.Client, key, method, url string, body []byte, prefer string) (*http.Response, error) {
	var payload io.Reader
	if body != nil {
		payload = bytes.NewReader(body)
	}
	req, err := http.NewRequestWithContext(ctx, method, url, payload)
	if err != nil {
		return nil, err
	}
	setSupabaseAuth(req, key)
	if body != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	if prefer != "" {
		req.Header.Set("Prefer", prefer)
	}
	return c.Do(req)
}

func supabaseFailed(resp *http.Response) error {
	if resp.StatusCode < 300 {
		return nil
	}
	msg, _ := io.ReadAll(io.LimitReader(resp.Body, 500))
	return fmt.Errorf("status %d: %s", resp.StatusCode, msg)
}

func newSaver() handSaver {
	var saver handSaver = &fileSaver{dir: handDir()}
	if base, key := supabaseEnv(); base != "" {
		saver = &supabaseSaver{url: base, key: key, http: &http.Client{Timeout: 15 * time.Second}}
	}
	log.Printf("Saving hands to %s", saver.describe())
	return saver
}

func waitOrStop(ctx context.Context, wait time.Duration) bool {
	select {
	case <-ctx.Done():
		return false
	case <-time.After(wait):
		return true
	}
}

func (t *Table) saveWithRetry(ctx context.Context, h savedHand) {
	failed, skipped := false, false
	for wait := firstSaveWait; ; wait = min(wait*2, maxSaveWait) {
		err := t.saver.save(&h)
		if errors.Is(err, errMockHand) {
			log.Printf("Hand %s: %v", h.Record.HandID, err)
			skipped = true
			break
		}
		if err == nil {
			break
		}
		log.Printf("!!! Saving hand %s failed, table paused, retrying in %s: %v", h.Record.HandID, wait, err)
		if !failed {
			failed = true
			t.mu.Lock()
			t.setNotice(TableNoticePayload{Kind: NoticeSaving, Message: "The table is paused until the last hand is saved."})
			t.mu.Unlock()
		}
		if !t.waitToRetry(ctx, wait) {
			log.Printf("!!! Hand %s not saved: the engine is stopping", h.Record.HandID)
			return
		}
	}
	if failed {
		log.Printf("Hand %s saved, table resumed", h.Record.HandID)
		t.mu.Lock()
		t.setNotice(TableNoticePayload{})
		t.mu.Unlock()
	}
	if t.onSaved != nil && !skipped {
		t.onSaved(h.Record)
	}
}

type supabaseSaver struct {
	url  string
	key  string
	http *http.Client

	mu      sync.Mutex
	prompts map[[2]string]client.PromptInfo
}

func (s *supabaseSaver) describe() string { return "Supabase (" + s.url + ")" }

func (s *supabaseSaver) save(h *savedHand) error {
	if h.Record.Config.Provider == "mock" {
		return errMockHand
	}
	if h.SystemPrompt == "" {
		table, version := h.Record.TableID, h.Record.Config.PromptVersion
		s.mu.Lock()
		info, known := s.prompts[[2]string{table, version}]
		s.mu.Unlock()
		if !known || version == "" {
			fetched, err := fetchPromptInfo()
			if err == nil && fetched.SystemPrompt == "" {
				err = fmt.Errorf("the LLM service returned an empty system prompt for %s", fetched.PromptVersion)
			}
			if err != nil {
				return fmt.Errorf("fetching the system prompt of %s: %w", cmp.Or(version, "a hand with no decision"), err)
			}
			s.mu.Lock()
			if s.prompts == nil {
				s.prompts = map[[2]string]client.PromptInfo{}
			}
			s.prompts[[2]string{table, fetched.PromptVersion}] = fetched
			s.mu.Unlock()
			if version == "" {
				version = fetched.PromptVersion
				h.Record.Config.PromptVersion = version
				h.Record.Config.Provider = cmp.Or(h.Record.Config.Provider, fetched.Provider)
				if h.Record.Config.Provider == "mock" {
					return errMockHand
				}
			}
			info, known = fetched, fetched.PromptVersion == version
		}
		if known {
			h.SystemPrompt, h.Settings = info.SystemPrompt, info.Settings
		} else {
			log.Printf("Hand %s ran prompt %s but the LLM service now runs %s; saving it on the system prompt already stored for %s", h.Record.HandID, version, info.PromptVersion, version)
		}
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

	resp, err := supabaseDo(context.Background(), s.http, s.key, "POST", s.url+"/rest/v1/rpc/save_hand", body, "")
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	return supabaseFailed(resp)
}

type fileSaver struct {
	dir string
	mu  sync.Mutex
}

func (s *fileSaver) describe() string { return "local files in " + s.dir + "/" }

func (s *fileSaver) save(h *savedHand) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if err := os.MkdirAll(s.dir, 0o755); err != nil {
		return err
	}
	if err := appendJSONLines(filepath.Join(s.dir, "prompts.jsonl"), h.Prompts); err != nil {
		return err
	}
	return appendJSONLines(filepath.Join(s.dir, "hands.jsonl"), []history.HandRecord{h.Record})
}

func appendJSONLines[T any](path string, rows []T) error {
	var lines bytes.Buffer
	enc := json.NewEncoder(&lines)
	for _, row := range rows {
		if err := enc.Encode(row); err != nil {
			return err
		}
	}
	f, err := os.OpenFile(path, os.O_APPEND|os.O_CREATE|os.O_WRONLY, 0o644)
	if err != nil {
		return err
	}
	defer f.Close()
	before, err := f.Stat()
	if err != nil {
		return err
	}
	if _, err := f.Write(lines.Bytes()); err != nil {
		return errors.Join(err, f.Truncate(before.Size()))
	}
	return nil
}
