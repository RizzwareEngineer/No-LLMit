package api

import (
	"time"

	"github.com/rizzwareengineer/no-LLMit/engine/game"
	"github.com/rizzwareengineer/no-LLMit/engine/stats"
)

type MessageType string

const (
	MsgGameState    MessageType = "game_state"
	MsgHandStart    MessageType = "hand_start"
	MsgLLMThinking  MessageType = "llm_thinking"
	MsgLLMAction    MessageType = "llm_action"
	MsgButtonCard   MessageType = "button_card"
	MsgButtonWinner MessageType = "button_winner"
	MsgTableNotice  MessageType = "table_notice"
	MsgSnapshot     MessageType = "snapshot"
	MsgStats        MessageType = "stats"
	MsgTableStats   MessageType = "table_stats"
)

type ServerMessage struct {
	Type    MessageType `json:"type"`
	Payload interface{} `json:"payload,omitempty"`
}

type GameStatePayload struct {
	HandNumber       int                  `json:"handNumber"`
	Street           string               `json:"street"`
	Pot              int                  `json:"pot"`
	CommunityCards   []string             `json:"communityCards"`
	CurrentPlayerIdx int                  `json:"currentPlayerIdx"`
	ButtonIdx        int                  `json:"buttonIdx"`
	Players          []PlayerStatePayload `json:"players"`
	Winners          []WinnerPayload      `json:"winners,omitempty"`
	Stakes           StakesPayload        `json:"stakes"`
	GameStartTime    string               `json:"gameStartTime"`
	NextHandInMs     int                  `json:"nextHandInMs,omitempty"`
	Pace             float64              `json:"pace,omitempty"`
	RunOut           bool                 `json:"runOut,omitempty"`
}

type PlayerStatePayload struct {
	ID         string   `json:"id"`
	Name       string   `json:"name"`
	Stack      int      `json:"stack"`
	HoleCards  []string `json:"holeCards,omitempty"`
	Status     string   `json:"status"`
	CurrentBet int      `json:"currentBet"`
	LastAction string   `json:"lastAction,omitempty"`
	LastAmount int      `json:"lastAmount,omitempty"`
	Acted      bool     `json:"acted,omitempty"`
	IsButton   bool     `json:"isButton"`
	Position   string   `json:"position"`
	Winnings   int      `json:"winnings"`
	HandNet    *int     `json:"handNet,omitempty"`
	WinChance  *int     `json:"winChance,omitempty"`
}

type WinnerPayload struct {
	PlayerIdx       int    `json:"playerIdx"`
	Amount          int    `json:"amount"`
	HandType        string `json:"handType"`
	HandDesc        string `json:"handDesc"`
	EligiblePlayers []int  `json:"eligiblePlayers"`
	PotNumber       int    `json:"potNumber"`
}

type StakesPayload struct {
	SmallBlind int `json:"smallBlind"`
	BigBlind   int `json:"bigBlind"`
}

type NoticeKind string

const (
	NoticeClosed  NoticeKind = "closed"
	NoticeCap     NoticeKind = "cap"
	NoticeOutage  NoticeKind = "outage"
	NoticeSaving  NoticeKind = "saving"
	NoticeCleared NoticeKind = ""
)

type TableNoticePayload struct {
	Kind      NoticeKind `json:"kind"`
	Message   string     `json:"message"`
	ReopensAt string     `json:"reopensAt,omitempty"`
}

type LLMThinkingPayload struct {
	Turn       int    `json:"turn"`
	PlayerIdx  int    `json:"playerIdx"`
	PlayerName string `json:"playerName"`
	BudgetMs   int    `json:"budgetMs"`
	ElapsedMs  int    `json:"elapsedMs"`
	Prompt     string `json:"prompt,omitempty"`
	startedAt  time.Time
}

type LLMActionPayload struct {
	Turn       int    `json:"turn"`
	PlayerIdx  int    `json:"playerIdx"`
	PlayerName string `json:"playerName"`
	Action     string `json:"action"`
	Amount     int    `json:"amount"`
	Reason     string `json:"reason"`
	Prompt     string `json:"prompt,omitempty"`
	Reply      string `json:"reply,omitempty"`
	Status     string `json:"status,omitempty"`
	Retried    bool   `json:"retried,omitempty"`
}

type ButtonCardPayload struct {
	PlayerIdx  int    `json:"playerIdx"`
	PlayerName string `json:"playerName"`
	Card       string `json:"card"`
}

type ButtonWinnerPayload struct {
	PlayerIdx  int    `json:"playerIdx"`
	PlayerName string `json:"playerName"`
}

func ConvertGameState(gs *game.GameState) GameStatePayload {
	players := make([]PlayerStatePayload, len(gs.Players))
	for i, p := range gs.Players {
		var lastAction string
		var lastAmount int
		if p.LastAction != nil {
			lastAction = p.LastAction.Name()
			lastAmount = p.LastAction.Amount
		}

		players[i] = PlayerStatePayload{
			ID:         p.ID,
			Name:       p.Name,
			Stack:      p.Stack,
			HoleCards:  game.CardStrings(p.HoleCards),
			Status:     p.Status.String(),
			CurrentBet: p.CurrentBet,
			LastAction: lastAction,
			LastAmount: lastAmount,
			Acted:      p.LastAction != nil && p.LastAction.Street == gs.Street,
			IsButton:   i == gs.ButtonIdx,
			Position:   gs.PositionName(i),
			Winnings:   p.Winnings,
			HandNet:    handNet(gs, i),
		}
	}

	for i, c := range winChances(gs) {
		players[i].WinChance = c
	}

	return GameStatePayload{
		HandNumber:       gs.HandNumber,
		Street:           gs.Street.String(),
		Pot:              gs.SimplifiedPotCalculation(),
		CommunityCards:   game.CardStrings(gs.CommunityCards),
		CurrentPlayerIdx: gs.CurrentPlayerIdx,
		ButtonIdx:        gs.ButtonIdx,
		Players:          players,
		Winners:          convertWinners(gs.Winners),
		Stakes: StakesPayload{
			SmallBlind: gs.Stakes.SmallBlind,
			BigBlind:   gs.Stakes.BigBlind,
		},
		GameStartTime: gs.GameStartTime.Format("2006-01-02T15:04:05Z07:00"),
		RunOut:        RunningOut(gs),
	}
}

func RunningOut(gs *game.GameState) bool {
	return !gs.IsHandComplete() && !gs.IsWaitingForAction() &&
		gs.CountActivePlayers() >= 2 && gs.CountActiveNonAllInPlayers() <= 1
}

func chanceInputs(gs *game.GameState) (holes [][]game.Card, seats []int, ok bool) {
	if !RunningOut(gs) {
		return nil, nil, false
	}
	for i, p := range gs.Players {
		if p.Status != game.PlayerActive && p.Status != game.PlayerAllIn {
			continue
		}
		if len(p.HoleCards) != 2 {
			return nil, nil, false
		}
		holes = append(holes, p.HoleCards)
		seats = append(seats, i)
	}
	return holes, seats, true
}

func WarmWinChances(gs *game.GameState) bool {
	holes, _, ok := chanceInputs(gs)
	if !ok || stats.CachedWinChances(holes, gs.CommunityCards) != nil {
		return false
	}
	stats.WinChances(holes, gs.CommunityCards)
	return true
}

func winChances(gs *game.GameState) []*int {
	holes, seats, ok := chanceInputs(gs)
	if !ok {
		return nil
	}
	out := make([]*int, len(gs.Players))
	for k, c := range stats.CachedWinChances(holes, gs.CommunityCards) {
		out[seats[k]] = &c
	}
	return out
}

func handNet(gs *game.GameState, idx int) *int {
	if !gs.IsHandComplete() || len(gs.Winners) == 0 {
		return nil
	}
	net := gs.Players[idx].Stack - gs.Players[idx].HandStartStack
	return &net
}

func convertWinners(winners []game.Winner) []WinnerPayload {
	var result []WinnerPayload
	for _, w := range winners {
		result = append(result, WinnerPayload{
			PlayerIdx:       w.PlayerIdx,
			Amount:          w.Amount,
			HandType:        w.HandType.String(),
			HandDesc:        w.HandDesc,
			EligiblePlayers: w.EligiblePlayers,
			PotNumber:       w.PotNumber,
		})
	}
	return result
}

func ParseActionType(s string) (game.ActionType, bool) {
	switch s {
	case "FOLD":
		return game.ActionFold, true
	case "CHECK":
		return game.ActionCheck, true
	case "CALL":
		return game.ActionCall, true
	case "RAISE":
		return game.ActionRaise, true
	case "ALL_IN":
		return game.ActionAllIn, true
	default:
		return game.ActionFold, false
	}
}
