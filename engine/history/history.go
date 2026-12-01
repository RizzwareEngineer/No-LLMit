package history

import (
	"bufio"
	"encoding/json"
	"io"
	"log"
	"strings"
	"time"

	"github.com/rizzwareengineer/no-LLMit/engine/game"
)

type HandRecord struct {
	Schema     int            `json:"schema"`
	HandID     string         `json:"hand_id"`
	TableID    string         `json:"table_id"`
	TableKey   string         `json:"table_key,omitempty"`
	HandNumber int            `json:"hand_number"`
	StartedAt  time.Time      `json:"started_at"`
	EndedAt    time.Time      `json:"ended_at"`
	Config     HandConfig     `json:"config"`
	ButtonSeat int            `json:"button_seat"`
	Seats      []SeatRecord   `json:"seats"`
	Blinds     []BlindRecord  `json:"blinds"`
	Deck       []string       `json:"deck"`
	Board      []string       `json:"board"`
	Actions    []ActionRecord `json:"actions"`
	Result     HandResult     `json:"result"`
}

type HandConfig struct {
	SmallBlind    int    `json:"small_blind"`
	BigBlind      int    `json:"big_blind"`
	Provider      string `json:"provider"`
	PromptVersion string `json:"prompt_version"`
	Memory        string `json:"memory"`
}

type SeatRecord struct {
	Seat       int      `json:"seat"`
	Name       string   `json:"name"`
	Model      string   `json:"model,omitempty"`
	Position   string   `json:"position"`
	StackStart int      `json:"stack_start"`
	HoleCards  []string `json:"hole_cards"`
	Rebought   bool     `json:"rebought,omitempty"`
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
	Parsed           ParsedAction          `json:"parsed"`
	Status           string                `json:"status"`
	Retried          bool                  `json:"retried"`
	Applied          AppliedAction         `json:"applied"`
	LatencyMs        int                   `json:"latency_ms"`
	TokensIn         *int                  `json:"tokens_in"`
	TokensOut        *int                  `json:"tokens_out"`
	CostUSD          *float64              `json:"cost_usd"`
	PromptVersion    string                `json:"prompt_version,omitempty"`
	Model            string                `json:"model,omitempty"`
	UpstreamProvider string                `json:"upstream_provider,omitempty"`
	ReasoningTokens  *int                  `json:"reasoning_tokens,omitempty"`
}

type ParsedAction struct {
	Action string `json:"action"`
	Amount int    `json:"amount"`
	Reason string `json:"reason"`
}

type AppliedAction struct {
	Type   string `json:"type"`
	Amount int    `json:"amount,omitempty"`
}

type HandResult struct {
	Pots     []PotRecord      `json:"pots"`
	Showdown []ShowdownRecord `json:"showdown"`
	Net      map[string]int   `json:"net"`
}

type PotRecord struct {
	Amount        int   `json:"amount"`
	WinnerSeat    int   `json:"winner_seat"`
	EligibleSeats []int `json:"eligible_seats,omitempty"`
	PotNumber     int   `json:"pot_number,omitempty"`
}

type ShowdownRecord struct {
	Seat      int      `json:"seat"`
	HoleCards []string `json:"hole_cards"`
}

func ReadHands(r io.Reader) ([]HandRecord, error) {
	var out []HandRecord
	scanner := bufio.NewScanner(r)
	scanner.Buffer(nil, 64<<20)
	for line := 1; scanner.Scan(); line++ {
		if len(strings.TrimSpace(scanner.Text())) == 0 {
			continue
		}
		var h HandRecord
		if err := json.Unmarshal(scanner.Bytes(), &h); err != nil {
			log.Printf("!!! Skipping unreadable hand on line %d: %v", line, err)
			continue
		}
		out = append(out, h)
	}
	return out, scanner.Err()
}
