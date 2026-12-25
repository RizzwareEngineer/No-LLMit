package game

import "slices"

type PlayerStatus int

const (
	PlayerActive PlayerStatus = iota
	PlayerFolded
	PlayerAllIn
)

func (ps PlayerStatus) String() string {
	return []string{"active", "folded", "all-in"}[ps]
}

type ActionType int

const (
	ActionFold ActionType = iota
	ActionCheck
	ActionCall
	ActionRaise
	ActionAllIn
)

var actionNames = []string{"FOLD", "CHECK", "CALL", "RAISE", "ALL_IN"}

func (at ActionType) String() string {
	return actionNames[at]
}

func ParseActionType(name string) (ActionType, bool) {
	i := slices.Index(actionNames, name)
	return ActionType(max(i, 0)), i >= 0
}

type Action struct {
	Type      ActionType
	Amount    int
	PlayerIdx int
}

type Move struct {
	Seat   int
	Name   string
	Amount int
	Street Street
	Pot    int
}

type Player struct {
	ID                string
	Name              string
	Stack             int
	HoleCards         []Card
	Status            PlayerStatus
	CurrentBet        int
	TotalBetThisHand  int
	HasActedThisRound bool
	RaiseClosed       bool
	LastMove          Move
	Winnings          int
	HandStartStack    int
}

func (p Player) InHand() bool { return p.Status != PlayerFolded }

func (p Player) canAct() bool { return p.Status == PlayerActive }

func (p Player) mustAct() bool { return p.canAct() && !p.HasActedThisRound }

func (p *Player) putIn(chips int) {
	p.Stack -= chips
	p.CurrentBet += chips
	p.TotalBetThisHand += chips
	if p.Stack == 0 {
		p.Status = PlayerAllIn
	}
}
