package game

import (
	"fmt"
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
	ID                 string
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
	Winners            []Winner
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

	gs := &GameState{
		ID:                 generateGameID(),
		Players:            players,
		CommunityCards:     []Card{},
		Pots:               []Pot{},
		Street:             StreetPreflop,
		ButtonIdx:          0,
		CurrentPlayerIdx:   -1,
		Stakes:             config.Stakes,
		HandNumber:         0,
		GameStartTime:      time.Now(),
		deck:               NewDeck(config.Seed),
		LLMActionsThisHand: []LLMAction{},
	}

	return gs
}

type ButtonCard struct {
	PlayerIdx  int
	PlayerName string
	Card       string
}

func (gs *GameState) DetermineButton() []ButtonCard {
	gs.deck.Shuffle()
	cards := make([]ButtonCard, len(gs.Players))

	highestIdx := 0
	var highestCard Card

	for i, p := range gs.Players {
		card := gs.deck.Deal(1)[0]
		cards[i] = ButtonCard{
			PlayerIdx:  i,
			PlayerName: p.Name,
			Card:       card.String(),
		}

		if i == 0 || card.compareForButton(highestCard) > 0 {
			highestCard = card
			highestIdx = i
		}
	}

	gs.ButtonIdx = highestIdx
	gs.deck.Shuffle()

	return cards
}

func (gs *GameState) StartHand() error {
	activeCount := 0
	for _, p := range gs.Players {
		if p.Stack > 0 {
			activeCount++
		}
	}
	if activeCount < 2 {
		return fmt.Errorf("not enough players to start hand (need at least 2, have %d)", activeCount)
	}

	gs.HandNumber++
	gs.deck.Shuffle()
	gs.ClearHand()

	if gs.HandNumber > 1 {
		gs.rotateButton()
	}
	gs.Street = StreetPreflop
	gs.postBlinds()
	gs.dealHoleCards()

	gs.CurrentPlayerIdx = gs.getFirstToAct()
	if gs.isBettingRoundComplete() {
		gs.CurrentPlayerIdx = -1
	}

	return nil
}

func (gs *GameState) ClearHand() {
	gs.CommunityCards = []Card{}
	gs.Winners = nil
	gs.resetPotsForNewHand()
	for i := range gs.Players {
		gs.Players[i].HoleCards = []Card{}
		gs.Players[i].LastAction = nil
		gs.Players[i].HasActedThisRound = false
		gs.Players[i].RaiseClosed = false
		gs.Players[i].HandStartStack = gs.Players[i].Stack
		gs.Players[i].Status = PlayerActive
		if gs.Players[i].Stack == 0 {
			gs.Players[i].Status = PlayerFolded
		}
	}
}

func (gs *GameState) rotateButton() {
	for i := 1; i <= len(gs.Players); i++ {
		idx := (gs.ButtonIdx + i) % len(gs.Players)
		if gs.Players[idx].Stack > 0 {
			gs.ButtonIdx = idx
			return
		}
	}
}

func (gs *GameState) postBlinds() {
	sbIdx, bbIdx := gs.blindSeats()

	sbPlayer := &gs.Players[sbIdx]
	sbAmount := min(gs.Stakes.SmallBlind, sbPlayer.Stack)
	sbPlayer.Stack -= sbAmount
	sbPlayer.CurrentBet = sbAmount
	sbPlayer.TotalBetThisHand = sbAmount
	if sbPlayer.Stack == 0 {
		sbPlayer.Status = PlayerAllIn
	}

	bbPlayer := &gs.Players[bbIdx]
	bbAmount := min(gs.Stakes.BigBlind, bbPlayer.Stack)
	bbPlayer.Stack -= bbAmount
	bbPlayer.CurrentBet = bbAmount
	bbPlayer.TotalBetThisHand = bbAmount
	if bbPlayer.Stack == 0 {
		bbPlayer.Status = PlayerAllIn
	}

	gs.CurrentBet = gs.Stakes.BigBlind
	gs.MinRaise = gs.Stakes.BigBlind

	gs.recordActionForLLMs(sbIdx, "post", sbAmount)
	gs.recordActionForLLMs(bbIdx, "post", bbAmount)
}

func (gs *GameState) blindSeats() (sb, bb int) {
	sb = gs.getNextActivePlayer(gs.ButtonIdx)
	if gs.getNextActivePlayer(sb) == gs.ButtonIdx {
		sb = gs.ButtonIdx
	}
	return sb, gs.getNextActivePlayer(sb)
}

func (gs *GameState) getNextActivePlayer(fromIdx int) int {
	for i := 1; i <= len(gs.Players); i++ {
		idx := (fromIdx + i) % len(gs.Players)
		if gs.Players[idx].Stack > 0 {
			return idx
		}
		if gs.Players[idx].Status == PlayerAllIn {
			return idx
		}
	}
	return -1
}

func (gs *GameState) dealHoleCards() {
	startIdx := (gs.ButtonIdx + 1) % len(gs.Players)

	for round := 0; round < 2; round++ {
		for i := 0; i < len(gs.Players); i++ {
			idx := (startIdx + i) % len(gs.Players)
			if gs.Players[idx].Status == PlayerFolded {
				continue
			}
			gs.Players[idx].HoleCards = append(gs.Players[idx].HoleCards, gs.deck.Deal(1)[0])
		}
	}
}

func (gs *GameState) AdvanceStreet() error {
	gs.collectBetsIntoPot()

	if gs.CountActivePlayers() == 1 {
		return gs.finishHandOnePlayerRemains()
	}
	runOut := gs.CountActiveNonAllInPlayers() <= 1

	switch gs.Street {
	case StreetPreflop:
		gs.Street = StreetFlop
		gs.dealFlop()
	case StreetFlop:
		gs.Street = StreetTurn
		gs.dealOne()
	case StreetTurn:
		gs.Street = StreetRiver
		gs.dealOne()
	case StreetRiver:
		return gs.resolveShowdown()
	}

	gs.resetBettingRound()
	gs.CurrentPlayerIdx = gs.getFirstToAct()
	if runOut {
		gs.CurrentPlayerIdx = -1
	}

	return nil
}

func (gs *GameState) dealFlop() {
	gs.deck.burn()
	gs.CommunityCards = append(gs.CommunityCards, gs.deck.Deal(3)...)
}

func (gs *GameState) dealOne() {
	gs.deck.burn()
	gs.CommunityCards = append(gs.CommunityCards, gs.deck.Deal(1)[0])
}

func (gs *GameState) finishHandOnePlayerRemains() error {
	winner := gs.awardPotToLastPlayer()
	if winner != nil {
		gs.Winners = []Winner{*winner}
	}
	gs.completeHand()
	return nil
}

func (gs *GameState) resolveShowdown() error {
	gs.calculatePots()
	gs.Winners = gs.awardPots(gs.CommunityCards, findWinners)

	for i := range gs.Winners {
		playerIdx := gs.Winners[i].PlayerIdx
		allCards := append([]Card{}, gs.Players[playerIdx].HoleCards...)
		allCards = append(allCards, gs.CommunityCards...)
		result := EvaluateHand(allCards)
		gs.Winners[i].HandType = result.HandType
		gs.Winners[i].HandDesc = getHandDescription(result)
	}

	gs.completeHand()
	return nil
}

func (gs *GameState) completeHand() {
	gs.Street = StreetComplete
	gs.LLMActionsThisHand = []LLMAction{}
}

func (gs *GameState) IsHandComplete() bool {
	return gs.Street == StreetComplete
}

func (gs *GameState) IsWaitingForAction() bool {
	return gs.CurrentPlayerIdx >= 0 && gs.CurrentPlayerIdx < len(gs.Players)
}

func (gs *GameState) NeedToAdvanceStreet() bool {
	if gs.IsHandComplete() {
		return false
	}
	return gs.isBettingRoundComplete()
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
		Pot:    gs.SimplifiedPotCalculation(),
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

func generateGameID() string {
	return fmt.Sprintf("game_%d", time.Now().UnixNano())
}
