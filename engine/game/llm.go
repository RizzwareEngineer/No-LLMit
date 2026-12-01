package game

type LLMValidAction struct {
	Type   string `json:"type"`
	Amount int    `json:"amount,omitempty"`
	Min    int    `json:"min,omitempty"`
	Max    int    `json:"max,omitempty"`
}

type LLMAction struct {
	Seat   int
	Action string
	Amount int
	Street Street
	Pot    int
}
