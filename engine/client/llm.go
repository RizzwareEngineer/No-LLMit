package client

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"time"

	"github.com/rizzwareengineer/no-LLMit/engine/game"
	"github.com/rizzwareengineer/no-LLMit/engine/history"
)

type Client struct{ URL, Token string }

const (
	DefaultTurnBudget = 50 * time.Second
	infoTimeout       = 5 * time.Second
)

func decideTimeout(budget time.Duration) time.Duration {
	return budget + 5*time.Second
}

type DecisionRequest struct {
	PlayerName   string                `json:"player_name"`
	SmallBlind   int                   `json:"small_blind"`
	BigBlind     int                   `json:"big_blind"`
	Seats        []Seat                `json:"seats"`
	Streets      []Street              `json:"streets"`
	Seat         int                   `json:"seat"`
	Position     string                `json:"position"`
	HoleCards    []string              `json:"hole_cards"`
	Pot          int                   `json:"pot"`
	ToCall       int                   `json:"to_call"`
	Stack        int                   `json:"stack"`
	LegalActions []game.LLMValidAction `json:"legal_actions"`
}

type Seat struct {
	Seat     int    `json:"seat"`
	Position string `json:"position"`
	Stack    int    `json:"stack"`
}

type Street struct {
	Street  string         `json:"street"`
	Board   []string       `json:"board"`
	Pot     int            `json:"pot"`
	Actions []StreetAction `json:"actions"`
}

type StreetAction struct {
	Seat   int    `json:"seat"`
	Action string `json:"action"`
	Amount int    `json:"amount,omitempty"`
}

type LLMDecisionResponse struct {
	Action    string `json:"action"`
	Amount    int    `json:"amount"`
	Reason    string `json:"reason"`
	LatencyMs int    `json:"latency_ms"`

	Status string `json:"status"`
	Error  string `json:"error"`
	Prompt string `json:"prompt"`

	PromptInfo
	ModelRequested string `json:"model_requested"`

	Attempts []Attempt `json:"attempts"`
}

type PromptInfo struct {
	PromptVersion string          `json:"prompt_version"`
	SystemPrompt  string          `json:"system_prompt"`
	Provider      string          `json:"provider"`
	Settings      json.RawMessage `json:"settings"`
}

type Attempt struct {
	history.AttemptRecord
	RetryPrompt string  `json:"retry_prompt"`
	Raw         *string `json:"raw"`
	Reasoning   *string `json:"reasoning"`
}

func call[T any](c Client, timeout time.Duration, method, path string, in any) (out T, err error) {
	var body io.Reader
	if in != nil {
		sent, err := json.Marshal(in)
		if err != nil {
			return out, fmt.Errorf("failed to marshal request: %w", err)
		}
		body = bytes.NewReader(sent)
	}
	req, err := http.NewRequest(method, c.URL+path, body)
	if err != nil {
		return out, err
	}
	if in != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	if c.Token != "" {
		req.Header.Set("Authorization", "Bearer "+c.Token)
	}
	resp, err := (&http.Client{Timeout: timeout}).Do(req)
	if err != nil {
		return out, fmt.Errorf("failed to call LLM service: %w", err)
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return out, fmt.Errorf("LLM service returned status %d", resp.StatusCode)
	}
	if err := json.NewDecoder(resp.Body).Decode(&out); err != nil {
		return out, fmt.Errorf("failed to decode response: %w", err)
	}
	return out, nil
}

func (c Client) Decide(req DecisionRequest, budget time.Duration) (*LLMDecisionResponse, error) {
	decision, err := call[LLMDecisionResponse](c, decideTimeout(budget), http.MethodPost, "/decide", req)
	if err != nil {
		return nil, err
	}
	return &decision, nil
}

func (c Client) Usage() (json.RawMessage, error) {
	return call[json.RawMessage](c, infoTimeout, http.MethodGet, "/usage", nil)
}

func (c Client) RenderPrompt(req DecisionRequest) (string, error) {
	body, err := call[struct{ Prompt string }](c, infoTimeout, http.MethodPost, "/prompt", req)
	return body.Prompt, err
}

type Lineup struct {
	Seated       []string
	TurnBudget   time.Duration
	CallsPerTurn int
}

func (c Client) Lineup() (Lineup, error) {
	body, err := call[struct {
		Seated       []string `json:"seated"`
		TurnBudgetS  float64  `json:"turn_budget_s"`
		CallsPerTurn int      `json:"calls_per_turn"`
	}](c, infoTimeout, http.MethodGet, "/models", nil)
	if err != nil {
		return Lineup{}, err
	}
	l := Lineup{body.Seated, time.Duration(body.TurnBudgetS * float64(time.Second)), body.CallsPerTurn}
	switch {
	case l.TurnBudget <= 0:
		return Lineup{}, errors.New("the LLM service names no turn_budget_s above 0")
	case l.CallsPerTurn <= 0:
		return Lineup{}, errors.New("the LLM service names no calls_per_turn above 0")
	}
	return l, nil
}
