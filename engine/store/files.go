package store

import (
	"bytes"
	"encoding/json"
	"os"
	"path/filepath"
	"sync"
	"time"

	"github.com/rizzwareengineer/no-LLMit/engine/history"
)

type files struct {
	dir string
	mu  sync.Mutex
}

func (f *files) hands() string   { return filepath.Join(f.dir, "hands.jsonl") }
func (f *files) prompts() string { return filepath.Join(f.dir, "prompts.jsonl") }

func (f *files) Save(h *Hand) error {
	f.mu.Lock()
	defer f.mu.Unlock()
	if err := os.MkdirAll(f.dir, 0o755); err != nil {
		return err
	}
	if err := appendJSONLines(f.prompts(), h.Prompts); err != nil {
		return err
	}
	return appendJSONLines(f.hands(), []history.HandRecord{h.Record})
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
	_, err = f.Write(lines.Bytes())
	return err
}

func (f *files) LoadAll(each EachHand) error {
	saved, err := os.Open(f.hands())
	if os.IsNotExist(err) {
		return nil
	}
	if err != nil {
		return err
	}
	defer saved.Close()
	return history.EachHand(saved, each)
}

func (f *files) LoadNew(since time.Time, each EachHand) error {
	return f.LoadAll(func(h history.HandRecord) {
		if !h.EndedAt.Before(since) {
			each(h)
		}
	})
}
