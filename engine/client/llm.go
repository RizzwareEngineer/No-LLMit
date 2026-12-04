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
	maxDecideTimeout  = 120 * time.Second
)

func decideTimeout(budget time.Duration) time.Duration {
	return min(budget+5*time.Second, maxDecideTimeout)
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

	Provider         string   `json:"provider"`
	Model            string   `json:"model"`
	TokensIn         *int     `json:"tokens_in"`
	TokensOut        *int     `json:"tokens_out"`
	CostUSD          *float64 `json:"cost_usd"`
	PromptVersion    string   `json:"prompt_version"`
	ReasoningTokens  *int     `json:"reasoning_tokens"`
	UpstreamProvider string   `json:"upstream_provider"`
	ModelRequested   string   `json:"model_requested"`

	Attempts []Attempt `json:"attempts"`
}

type Attempt struct {
	history.AttemptRecord
	Raw       *string `json:"raw"`
	Reasoning *string `json:"reasoning"`
}

func GetLLMDecision(req DecisionRequest, budget time.Duration) (*LLMDecisionResponse, error) {
	jsonBody, err := json.Marshal(req)
	if err != nil {
		return nil, fmt.Errorf("failed to marshal request: %w", err)
	}

	httpClient := &http.Client{Timeout: decideTimeout(budget)}
	url := fmt.Sprintf("%s/decide", llmServiceURL)

	httpReq, err := newLLMRequest("POST", url, bytes.NewReader(jsonBody))
	if err != nil {
		return nil, err
	}
	httpReq.Header.Set("Content-Type", "application/json")
	resp, err := httpClient.Do(httpReq)
	if err != nil {
		return nil, fmt.Errorf("failed to call LLM service: %w", err)
	}
	defer resp.Body.Close()

	if resp.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("LLM service returned status %d", resp.StatusCode)
	}

	var result LLMDecisionResponse
	if err := json.NewDecoder(resp.Body).Decode(&result); err != nil {
		return nil, fmt.Errorf("failed to decode response: %w", err)
	}

	return &result, nil
}

func getJSON(path string, out any) error {
	req, err := newLLMRequest("GET", llmServiceURL+path, nil)
	if err != nil {
		return err
	}
	resp, err := infoClient.Do(req)
	if err != nil {
		return fmt.Errorf("LLM service not reachable: %w", err)
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return fmt.Errorf("LLM service returned status %d", resp.StatusCode)
	}
	if err := json.NewDecoder(resp.Body).Decode(out); err != nil {
		return fmt.Errorf("failed to decode response: %w", err)
	}
	return nil
}

var llmServiceToken = os.Getenv("LLM_SERVICE_TOKEN")

func newLLMRequest(method, url string, body io.Reader) (*http.Request, error) {
	req, err := http.NewRequest(method, url, body)
	if err != nil {
		return nil, err
	}
	if llmServiceToken != "" {
		req.Header.Set("Authorization", "Bearer "+llmServiceToken)
	}
	return req, nil
}

var infoClient = &http.Client{Timeout: 5 * time.Second}

func GetLLMUsage() (json.RawMessage, error) {
	var raw json.RawMessage
	if err := getJSON("/usage", &raw); err != nil {
		return nil, err
	}
	return raw, nil
}

type PromptInfo struct {
	PromptVersion string          `json:"prompt_version"`
	SystemPrompt  string          `json:"system_prompt"`
	Provider      string          `json:"provider"`
	Settings      json.RawMessage `json:"settings"`
}

func GetPromptInfo() (PromptInfo, error) {
	var body PromptInfo
	err := getJSON("/prompt", &body)
	return body, err
}

func RenderPrompt(req DecisionRequest) (string, error) {
	jsonBody, err := json.Marshal(req)
	if err != nil {
		return "", err
	}
	httpReq, err := newLLMRequest("POST", llmServiceURL+"/prompt", bytes.NewReader(jsonBody))
	if err != nil {
		return "", err
	}
	httpReq.Header.Set("Content-Type", "application/json")
	resp, err := infoClient.Do(httpReq)
	if err != nil {
		return "", fmt.Errorf("LLM service not reachable: %w", err)
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return "", fmt.Errorf("LLM service returned status %d", resp.StatusCode)
	}
	var body struct {
		Prompt string `json:"prompt"`
	}
	if err := json.NewDecoder(resp.Body).Decode(&body); err != nil {
		return "", fmt.Errorf("failed to decode response: %w", err)
	}
	return body.Prompt, nil
}

func GetSeated(session int) ([]string, time.Duration, error) {
	var body struct {
		Seated      []string `json:"seated"`
		TurnBudgetS float64  `json:"turn_budget_s"`
	}
	err := getJSON(fmt.Sprintf("/models?session=%d", session), &body)
	budget := DefaultTurnBudget
	if err == nil && body.TurnBudgetS > 0 {
		budget = time.Duration(body.TurnBudgetS * float64(time.Second))
	}
	return body.Seated, budget, err
}
