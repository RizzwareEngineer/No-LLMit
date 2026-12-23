package store

import (
	"encoding/json"
	"errors"
	"log"
	"net/http"
	"time"

	"github.com/rizzwareengineer/no-LLMit/engine/history"
)

type Hand struct {
	Record       history.HandRecord
	Prompts      []history.HandPrompt
	SystemPrompt string
	Settings     json.RawMessage
}

var ErrMockHand = errors.New("a hand played by the mock provider is not saved to Supabase")

type HandSaver interface {
	Save(h *Hand) error
}

type EachHand func(history.HandRecord)

type HandLoader interface {
	LoadAll(each EachHand) error
	LoadNew(since time.Time, each EachHand) error
}

type Waitlist interface {
	Add(email string) (added bool, err error)
	Count() (int, error)
}

type Store struct {
	Saver    HandSaver
	Loader   HandLoader
	Waitlist Waitlist
}

type Config struct{ SupabaseURL, SupabaseKey, Dir string }

func Open(c Config) Store {
	if c.SupabaseURL == "" {
		log.Printf("Saving hands to local files in %s/", c.Dir)
		hands := &files{dir: c.Dir}
		return Store{hands, hands, &memoryWaitlist{emails: map[string]bool{}}}
	}
	log.Printf("Saving hands to Supabase (%s)", c.SupabaseURL)
	within := func(timeout time.Duration) supabase {
		return supabase{url: c.SupabaseURL, key: c.SupabaseKey, http: &http.Client{Timeout: timeout}}
	}
	hands := supabaseHands{saving: within(15 * time.Second), loading: within(60 * time.Second)}
	return Store{hands, hands, &supabaseWaitlist{supabase: within(15 * time.Second)}}
}
