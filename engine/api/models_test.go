package api

import (
	"encoding/json"
	"errors"
	"time"

	"github.com/rizzwareengineer/no-LLMit/engine/client"
)

type decideFunc = func(client.DecisionRequest, time.Duration) (*client.LLMDecisionResponse, error)

type fakeModels struct {
	decide decideFunc
	render func(client.DecisionRequest) (string, error)
	usage  func() (json.RawMessage, error)
	seated func() ([]string, time.Duration, error)
}

func (f fakeModels) Decide(req client.DecisionRequest, budget time.Duration) (*client.LLMDecisionResponse, error) {
	return f.decide(req, budget)
}

func (f fakeModels) RenderPrompt(req client.DecisionRequest) (string, error) {
	if f.render == nil {
		return "", errors.New("no LLM service in tests")
	}
	return f.render(req)
}

func (f fakeModels) Usage() (json.RawMessage, error) { return f.usage() }

func (f fakeModels) Seated() ([]string, time.Duration, error) {
	if f.seated == nil {
		return nil, 0, errors.New("no LLM service in tests")
	}
	return f.seated()
}

func served(tables []*Table, decide decideFunc) {
	for _, tbl := range tables {
		tbl.models = fakeModels{decide: decide}
	}
}
