package client

import (
	"bytes"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"os"
	"time"

	"github.com/rizzwareengineer/no-LLMit/engine/game"
	"github.com/rizzwareengineer/no-LLMit/engine/history"
)

var llmServiceURL = getEnv("LLM_SERVICE_URL", "http://localhost:5001")

const (
	DefaultTurnBudget = 50 * time.Second
	infoTimeout       = 5 * time.Second
)

func decideTimeout(budget time.Duration) time.Duration {
	return budget + 5*time.Second
}

func getEnv(key, fallback string) string {
	if val := os.Getenv(key); val != "" {
		return val
	}
	return fallback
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
	Raw       string `json:"raw"`
	LatencyMs int    `json:"latency_ms"`

	Status      string `json:"status"`
	Retried     bool   `json:"retried"`
	Error       string `json:"error"`
	Prompt      string `json:"prompt"`
	RetryPrompt string `json:"retry_prompt"`

	Provider       string `json:"provider"`
	Model          string `json:"model"`
	PromptVersion  string `json:"prompt_version"`
	ModelRequested string `json:"model_requested"`

	Attempts []Attempt `json:"attempts"`
}

type Attempt struct {
	history.AttemptRecord
	Raw       *string `json:"raw"`
	Reasoning *string `json:"reasoning"`
}

var llmServiceToken = os.Getenv("LLM_SERVICE_TOKEN")

func call[T any](timeout time.Duration, method, path string, in any) (out T, err error) {
	var body io.Reader
	if in != nil {
		sent, err := json.Marshal(in)
		if err != nil {
			return out, fmt.Errorf("failed to marshal request: %w", err)
		}
		body = bytes.NewReader(sent)
	}
	req, err := http.NewRequest(method, llmServiceURL+path, body)
	if err != nil {
		return out, err
	}
	if in != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	if llmServiceToken != "" {
		req.Header.Set("Authorization", "Bearer "+llmServiceToken)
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

func GetLLMDecision(req DecisionRequest, budget time.Duration) (*LLMDecisionResponse, error) {
	decision, err := call[LLMDecisionResponse](decideTimeout(budget), http.MethodPost, "/decide", req)
	if err != nil {
		return nil, err
	}
	return &decision, nil
}

func GetLLMUsage() (json.RawMessage, error) {
	return call[json.RawMessage](infoTimeout, http.MethodGet, "/usage", nil)
}

type PromptInfo struct {
	PromptVersion string          `json:"prompt_version"`
	SystemPrompt  string          `json:"system_prompt"`
	Provider      string          `json:"provider"`
	Settings      json.RawMessage `json:"settings"`
}

func GetPromptInfo() (PromptInfo, error) {
	return call[PromptInfo](infoTimeout, http.MethodGet, "/prompt", nil)
}

func RenderPrompt(req DecisionRequest) (string, error) {
	body, err := call[struct{ Prompt string }](infoTimeout, http.MethodPost, "/prompt", req)
	return body.Prompt, err
}

func GetSeated(session int) ([]string, time.Duration, error) {
	body, err := call[struct {
		Seated      []string `json:"seated"`
		TurnBudgetS float64  `json:"turn_budget_s"`
	}](infoTimeout, http.MethodGet, fmt.Sprintf("/models?session=%d", session), nil)
	budget := DefaultTurnBudget
	if err == nil && body.TurnBudgetS > 0 {
		budget = time.Duration(body.TurnBudgetS * float64(time.Second))
	}
	return body.Seated, budget, err
}
