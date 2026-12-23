package game

import (
	"fmt"
	"slices"
	"time"
)

type Street int

const (
	StreetPreflop Street = iota
	StreetFlop
	StreetTurn
	StreetRiver
	StreetComplete
)

func (s Street) String() string {
	return []string{"preflop", "flop", "turn", "river", "complete"}[s]
}

type Stakes struct {
	SmallBlind int
	BigBlind   int
}

type GameConfig struct {
	PlayerNames   []string
	StartingStack int
	Stakes        Stakes
	Seed          int64
}

type GameState struct {
	Players            []Player
	CommunityCards     []Card
	Pots               []Pot
	Uncalled           []Uncalled
	Street             Street
	ButtonIdx          int
	CurrentPlayerIdx   int
	CurrentBet         int
	MinRaise           int
	Stakes             Stakes
	HandNumber         int
	GameStartTime      time.Time
	deck               *Deck
	LLMActionsThisHand []LLMAction
}

func NewGame(config GameConfig) *GameState {
	players := make([]Player, len(config.PlayerNames))
	for i, name := range config.PlayerNames {
		players[i] = Player{
			ID:        fmt.Sprintf("%d", i+1),
			Name:      name,
			Stack:     config.StartingStack,
			HoleCards: []Card{},
			Status:    PlayerActive,
		}
	}

	return &GameState{
		Players:            players,
		CommunityCards:     []Card{},
		Pots:               []Pot{},
		CurrentPlayerIdx:   -1,
		Stakes:             config.Stakes,
		GameStartTime:      time.Now(),
		deck:               NewDeck(config.Seed),
		LLMActionsThisHand: []LLMAction{},
	}
}

type ButtonCard struct {
	PlayerName string
	Card       string
}

func (gs *GameState) DetermineButton() []ButtonCard {
	gs.deck.Shuffle()
	cards := make([]ButtonCard, len(gs.Players))
	var highest Card
	for i, p := range gs.Players {
		card := gs.deck.Deal(1)[0]
		cards[i] = ButtonCard{PlayerName: p.Name, Card: card.String()}
		if card.compareForButton(highest) > 0 {
			highest, gs.ButtonIdx = card, i
		}
	}
	gs.deck.Shuffle()
	return cards
}

func (gs *GameState) StartHand() error { return gs.startHand(nil) }

func (gs *GameState) startHand(fixedDeck []Card) error {
	if n := gs.count(func(p Player) bool { return p.Stack > 0 }); n < 2 {
		return fmt.Errorf("not enough players to start hand (need at least 2, have %d)", n)
	}

	lastHandCounts := len(gs.Pots) > 0
	gs.HandNumber++
	gs.deck.Shuffle()
	if fixedDeck != nil {
		gs.deck.cards = fixedDeck
	}
	gs.clearHand()
	if lastHandCounts {
		gs.ButtonIdx = gs.nextSeat(gs.ButtonIdx, Player.inHand)
	}
	gs.Street = StreetPreflop
	small, big := gs.blindSeats()
	gs.postBlinds(small, big)
	gs.dealHoleCards()
	gs.askNextAfter(big)
	return nil
}

func (gs *GameState) TakeBackHand() {
	for i := range gs.Players {
		p := &gs.Players[i]
		p.Winnings -= p.Stack - p.HandStartStack
		p.Stack = p.HandStartStack
	}
	gs.clearHand()
}

func (gs *GameState) clearHand() {
	gs.CommunityCards = []Card{}
	gs.Pots, gs.Uncalled = []Pot{}, nil
	for i, p := range gs.Players {
		status := PlayerActive
		if p.Stack == 0 {
			status = PlayerFolded
		}
		gs.Players[i] = Player{ID: p.ID, Name: p.Name, Stack: p.Stack, HandStartStack: p.Stack, Winnings: p.Winnings, HoleCards: []Card{}, Status: status}
	}
}

func (gs *GameState) nextSeat(from int, holds func(Player) bool) int {
	for i := range gs.Players {
		seat := (from + 1 + i) % len(gs.Players)
		if holds(gs.Players[seat]) {
			return seat
		}
	}
	return -1
}

func (gs *GameState) postBlinds(smallSeat, bigSeat int) {
	small, big := &gs.Players[smallSeat], &gs.Players[bigSeat]
	small.putIn(min(gs.Stakes.SmallBlind, small.Stack))
	big.putIn(min(gs.Stakes.BigBlind, big.Stack))
	gs.CurrentBet, gs.MinRaise = gs.Stakes.BigBlind, gs.Stakes.BigBlind
	gs.recordActionForLLMs(smallSeat, "post", small.CurrentBet)
	gs.recordActionForLLMs(bigSeat, "post", big.CurrentBet)
}

func (gs *GameState) blindSeats() (small, big int) {
	small = gs.nextSeat(gs.ButtonIdx, Player.inHand)
	if gs.nextSeat(small, Player.inHand) == gs.ButtonIdx {
		small = gs.ButtonIdx
	}
	return small, gs.nextSeat(small, Player.inHand)
}

func (gs *GameState) dealHoleCards() {
	n := len(gs.Players)
	for i := range 2 * n {
		if p := &gs.Players[(gs.ButtonIdx+1+i)%n]; p.inHand() {
			p.HoleCards = append(p.HoleCards, gs.deck.Deal(1)...)
		}
	}
}

func (gs *GameState) AdvanceStreet() {
	gs.clearStreetBets()

	if gs.CountInHand() == 1 {
		gs.finishHand()
		return
	}

	switch gs.Street {
	case StreetPreflop:
		gs.dealStreet(StreetFlop, 3)
	case StreetFlop:
		gs.dealStreet(StreetTurn, 1)
	case StreetTurn:
		gs.dealStreet(StreetRiver, 1)
	case StreetRiver:
		gs.finishHand()
		return
	}

	gs.resetBettingRound()
	gs.askNextAfter(gs.ButtonIdx)
}

func (gs *GameState) dealStreet(street Street, cards int) {
	gs.Street = street
	gs.deck.burn()
	gs.CommunityCards = append(gs.CommunityCards, gs.deck.Deal(cards)...)
}

func (gs *GameState) finishHand() {
	ranks, names := make([]int, len(gs.Players)), make([]string, len(gs.Players))
	for i, p := range gs.Players {
		hand := EvaluateHand(slices.Concat(p.HoleCards, gs.CommunityCards))
		ranks[i], names[i] = hand.HandRank, DescribeHand(hand)
		if gs.CountInHand() == 1 {
			names[i] = "others folded"
		}
	}
	gs.calculatePots()
	gs.awardPots(ranks, names)
	for i := range gs.Players {
		p := &gs.Players[i]
		p.Winnings += p.Stack - p.HandStartStack
	}
	gs.Street = StreetComplete
	gs.LLMActionsThisHand = []LLMAction{}
}

func (gs *GameState) IsHandComplete() bool {
	return gs.Street == StreetComplete
}

func (gs *GameState) IsWaitingForAction() bool {
	return gs.CurrentPlayerIdx >= 0
}

func (gs *GameState) IsStreetDue() bool {
	return !gs.IsHandComplete() && !gs.IsWaitingForAction()
}

func (gs *GameState) RebuyBrokePlayers(stack int) []int {
	var rebought []int
	for i := range gs.Players {
		if gs.Players[i].Stack == 0 {
			gs.Players[i].Stack = stack
			gs.Players[i].Status = PlayerActive
			rebought = append(rebought, i)
		}
	}
	return rebought
}

func (gs *GameState) DeckOrder() []string {
	return CardStrings(gs.deck.cards)
}

func (gs *GameState) recordActionForLLMs(seat int, action string, amount int) {
	gs.LLMActionsThisHand = append(gs.LLMActionsThisHand, LLMAction{
		Seat:   seat,
		Action: action,
		Amount: amount,
		Street: gs.Street,
		Pot:    gs.PotTotal(),
	})
}

var middlePositions = [][]string{
	1: {"CO"},
	2: {"UTG", "CO"},
	3: {"UTG", "MP", "CO"},
	4: {"UTG", "MP", "HJ", "CO"},
	5: {"UTG", "UTG+1", "MP", "HJ", "CO"},
	6: {"UTG", "UTG+1", "MP", "MP+1", "HJ", "CO"},
}

func (gs *GameState) PositionName(playerIdx int) string {
	numPlayers := len(gs.Players)
	distFromButton := (playerIdx - gs.ButtonIdx + numPlayers) % numPlayers

	switch {
	case distFromButton == 0:
		return "BTN"
	case numPlayers == 2:
		return "BB"
	case distFromButton == 1:
		return "SB"
	case distFromButton == 2:
		return "BB"
	case numPlayers-3 >= len(middlePositions):
		return "MP"
	}
	return middlePositions[numPlayers-3][distFromButton-3]
}
