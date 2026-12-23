package store

import (
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"

	"github.com/rizzwareengineer/no-LLMit/engine/history"
)

func TestFileSaverKeepsEachTablesHandsWhole(t *testing.T) {
	s := &files{dir: t.TempDir()}
	big := strings.Repeat("x", 4_000)
	var wg sync.WaitGroup
	for table := range 4 {
		wg.Add(1)
		go func() {
			defer wg.Done()
			for n := 1; n <= 5; n++ {
				id := fmt.Sprintf("tbl_%d-%06d", table, n)
				h := Hand{Record: history.HandRecord{Schema: history.Schema, HandID: id, TableID: fmt.Sprintf("tbl_%d", table)}}
				for p := 1; p <= 3; p++ {
					h.Prompts = append(h.Prompts, history.HandPrompt{PromptID: fmt.Sprintf("%s-%02d", id, p), Prompt: big})
				}
				if err := s.Save(&h); err != nil {
					t.Error(err)
				}
			}
		}()
	}
	wg.Wait()
	hands, err := collect(s.LoadAll)
	if err != nil || len(hands) != 20 {
		t.Fatalf("%d hands read back: %v", len(hands), err)
	}
	ids := map[string]bool{}
	for _, h := range hands {
		ids[h.HandID] = true
	}
	if len(ids) != 20 {
		t.Errorf("%d distinct hand ids, want 20", len(ids))
	}
	raw, err := os.ReadFile(filepath.Join(s.dir, "prompts.jsonl"))
	if err != nil {
		t.Fatal(err)
	}
	lines := strings.Split(strings.TrimSuffix(string(raw), "\n"), "\n")
	if len(lines) != 60 {
		t.Fatalf("%d prompt lines, want 60", len(lines))
	}
	hand := ""
	for i, line := range lines {
		var p history.HandPrompt
		if err := json.Unmarshal([]byte(line), &p); err != nil || len(p.Prompt) != len(big) {
			t.Fatalf("prompt line %d is not whole: %v", i, err)
		}
		if i%3 == 0 {
			hand = strings.TrimSuffix(p.PromptID, "-01")
		}
		if want := fmt.Sprintf("%s-%02d", hand, i%3+1); p.PromptID != want {
			t.Fatalf("prompt line %d is %s, want %s: one hand's prompts were split by another's", i, p.PromptID, want)
		}
	}
}

func TestFileSaverRetryKeepsTheHandOnceWithAllItsPrompts(t *testing.T) {
	s := &files{dir: t.TempDir()}
	h := Hand{Record: history.HandRecord{Schema: history.Schema, HandID: "h1"}, Prompts: []history.HandPrompt{{PromptID: "h1-01"}, {PromptID: "h1-02"}}}
	prompts := filepath.Join(s.dir, "prompts.jsonl")
	if err := os.Mkdir(prompts, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := s.Save(&h); err == nil {
		t.Fatal("the save did not fail")
	}
	if got, err := collect(s.LoadAll); err != nil || len(got) != 0 {
		t.Errorf("after the failed save: %d hands, %v; want none without their prompts", len(got), err)
	}
	if err := os.Remove(prompts); err != nil {
		t.Fatal(err)
	}
	if err := s.Save(&h); err != nil {
		t.Fatal(err)
	}
	if got, err := collect(s.LoadAll); err != nil || len(got) != 1 {
		t.Errorf("after the retry: %d hands, %v; want 1", len(got), err)
	}
	raw, err := os.ReadFile(prompts)
	if err != nil {
		t.Fatal(err)
	}
	if lines := strings.Split(strings.TrimSuffix(string(raw), "\n"), "\n"); len(lines) != 2 || !strings.Contains(lines[0], "h1-01") || !strings.Contains(lines[1], "h1-02") {
		t.Errorf("prompt lines %q, want h1-01 and h1-02 once each", lines)
	}
}
