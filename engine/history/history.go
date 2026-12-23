package history

import (
	"bufio"
	"encoding/json"
	"fmt"
	"io"
	"log"
	"strings"
	"time"

	"github.com/rizzwareengineer/no-LLMit/engine/game"
)

type HandRecord struct {
	Schema     int             `json:"schema"`
	HandID     string          `json:"hand_id"`
	TableID    string          `json:"table_id"`
	TableKey   string          `json:"table_key,omitempty"`
	HandNumber int             `json:"hand_number"`
	StartedAt  time.Time       `json:"started_at"`
	EndedAt    time.Time       `json:"ended_at"`
	Config     HandConfig      `json:"config"`
	ButtonSeat int             `json:"button_seat"`
	Seats      []SeatRecord    `json:"seats"`
	Blinds     []BlindRecord   `json:"blinds"`
	Deck       []string        `json:"deck"`
	Board      []string        `json:"board"`
	Actions    []ActionRecord  `json:"actions"`
	Result     HandResult      `json:"result"`
	AIEV       map[int]float64 `json:"aiev"`
}

const Schema = 3

const (
	StatusOK             = "ok"
	StatusIllegal        = "illegal"
	StatusUnparseable    = "unparseable"
	StatusTimeout        = "timeout"
	StatusAPIError       = "api_error"
	StatusServiceError   = "service_error"
	StatusEngineRejected = "engine_rejected"
)

type HandConfig struct {
	SmallBlind    int    `json:"small_blind"`
	BigBlind      int    `json:"big_blind"`
	StartingStack int    `json:"starting_stack,omitempty"`
	Provider      string `json:"provider"`
	PromptVersion string `json:"prompt_version"`
	Memory        string `json:"memory"`
	EngineCommit  string `json:"engine_commit"`
}

type SeatRecord struct {
	Seat           int      `json:"seat"`
	Name           string   `json:"name"`
	Model          string   `json:"model,omitempty"`
	ModelRequested *string  `json:"model_requested"`
	Position       string   `json:"position"`
	StackStart     int      `json:"stack_start"`
	HoleCards      []string `json:"hole_cards"`
	Rebought       bool     `json:"rebought,omitempty"`
}

type BlindRecord struct {
	Seat   int `json:"seat"`
	Amount int `json:"amount"`
}

type ActionRecord struct {
	N                int                   `json:"n"`
	Street           string                `json:"street"`
	Seat             int                   `json:"seat"`
	Player           string                `json:"player"`
	PotBefore        int                   `json:"pot_before"`
	ToCall           int                   `json:"to_call"`
	StackBefore      int                   `json:"stack_before"`
	LegalActions     []game.LLMValidAction `json:"legal_actions"`
	PromptID         string                `json:"prompt_id"`
	Parsed           *ParsedAction         `json:"parsed"`
	Status           string                `json:"status"`
	Retried          bool                  `json:"retried"`
	Applied          AppliedAction         `json:"applied"`
	LatencyMs        *int                  `json:"latency_ms"`
	TokensIn         *int                  `json:"tokens_in"`
	TokensOut        *int                  `json:"tokens_out"`
	CostUSD          *float64              `json:"cost_usd"`
	PromptVersion    string                `json:"prompt_version,omitempty"`
	Model            string                `json:"model,omitempty"`
	UpstreamProvider string                `json:"upstream_provider,omitempty"`
	ReasoningTokens  *int                  `json:"reasoning_tokens,omitempty"`
	DecidedAt        *time.Time            `json:"decided_at"`
	ModelRequested   *string               `json:"model_requested"`
	Error            *string               `json:"error"`
	FallbackReason   *string               `json:"fallback_reason"`
	Attempts         []AttemptRecord       `json:"attempts"`
}

type ParsedAction struct {
	Action string `json:"action"`
	Amount int    `json:"amount"`
	Reason string `json:"reason"`
}

type AttemptMove struct {
	Action string `json:"action"`
	Amount *int   `json:"amount"`
	Reason string `json:"reason"`
}

type AttemptRecord struct {
	Attempt          int          `json:"attempt"`
	Parsed           *AttemptMove `json:"parsed"`
	StatedAction     *string      `json:"stated_action"`
	ProblemCode      *string      `json:"problem_code"`
	Problem          *string      `json:"problem"`
	FinishReason     *string      `json:"finish_reason"`
	Model            *string      `json:"model"`
	UpstreamProvider *string      `json:"upstream_provider"`
	GenerationID     *string      `json:"generation_id"`
	TokensIn         *int         `json:"tokens_in"`
	TokensOut        *int         `json:"tokens_out"`
	ReasoningTokens  *int         `json:"reasoning_tokens"`
	CachedTokens     *int         `json:"cached_tokens"`
	CostUSD          *float64     `json:"cost_usd"`
	LatencyMs        *int         `json:"latency_ms"`
	ProviderRetries  int          `json:"provider_retries"`
	TimedOut         bool         `json:"timed_out"`
	Error            *string      `json:"error"`
}

type AppliedAction struct {
	Type   string `json:"type"`
	Amount int    `json:"amount,omitempty"`
}

type HandResult struct {
	Pots     []PotRecord      `json:"pots"`
	Uncalled []UncalledRecord `json:"uncalled"`
	Showdown []ShowdownRecord `json:"showdown"`
	Net      map[string]int   `json:"net"`
}

type PotRecord struct {
	Amount        int   `json:"amount"`
	WinnerSeat    int   `json:"winner_seat"`
	EligibleSeats []int `json:"eligible_seats,omitempty"`
	PotNumber     int   `json:"pot_number,omitempty"`
}

type UncalledRecord struct {
	Seat   int `json:"seat"`
	Amount int `json:"amount"`
}

type ShowdownRecord struct {
	Seat      int      `json:"seat"`
	HoleCards []string `json:"hole_cards"`
	Hand      string   `json:"hand"`
}

func EachHand(r io.Reader, each func(HandRecord)) error {
	scanner := bufio.NewScanner(r)
	scanner.Buffer(nil, 64<<20)
	for line := 1; scanner.Scan(); line++ {
		if len(strings.TrimSpace(scanner.Text())) == 0 {
			continue
		}
		h, err := ReadHand(scanner.Bytes())
		if err != nil {
			log.Printf("!!! Skipping unreadable hand on line %d: %v", line, err)
			continue
		}
		each(h)
	}
	return scanner.Err()
}

func ReadHands(r io.Reader) ([]HandRecord, error) {
	var out []HandRecord
	err := EachHand(r, func(h HandRecord) { out = append(out, h) })
	return out, err
}

func ReadHand(b []byte) (HandRecord, error) {
	var h HandRecord
	if err := json.Unmarshal(b, &h); err != nil {
		return HandRecord{}, err
	}
	if err := Check(h); err != nil {
		return HandRecord{}, err
	}
	return h, nil
}

func Check(h HandRecord) error {
	if h.Schema != Schema {
		return fmt.Errorf("hand %s has schema %d; this engine reads only %d", h.HandID, h.Schema, Schema)
	}
	for _, s := range h.Seats {
		if _, ok := h.AIEV[s.Seat]; !ok {
			return fmt.Errorf("hand %s has no all-in EV for seat %d", h.HandID, s.Seat)
		}
	}
	return nil
}
