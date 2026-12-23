package game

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

func (at ActionType) String() string {
	return []string{"FOLD", "CHECK", "CALL", "RAISE", "ALL_IN"}[at]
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

func (p Player) inHand() bool { return p.Status != PlayerFolded }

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
