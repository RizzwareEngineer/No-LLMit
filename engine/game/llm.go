package game

type LLMAction struct {
	Seat   int
	Action string
	Amount int
	Street Street
	Pot    int
}
