// Stream message types and payloads sent to the frontend (web/) on GET /stream.
package api

import (
	"time"

	"github.com/rizzwareengineer/no-LLMit/engine/game"
)

type MessageType string

const (
	MsgGameState    MessageType = "game_state"
	MsgHandStart    MessageType = "hand_start"
	MsgLLMThinking  MessageType = "llm_thinking"
	MsgLLMAction    MessageType = "llm_action"
	MsgButtonCard   MessageType = "button_card"   // Card dealt for button determination
	MsgButtonWinner MessageType = "button_winner" // Who won the button
	MsgTableNotice  MessageType = "table_notice"  // Table stopped or paused; an empty kind clears it
	MsgSnapshot     MessageType = "snapshot"      // Every table as it is now; replaces all table state
	MsgStats        MessageType = "stats"         // All-time stats: the full body, or the rows that changed
	MsgTableStats   MessageType = "table_stats"   // One table's profit and loss, whole; the snapshot carries each table's last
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
	NextHandInMs     int                  `json:"nextHandInMs,omitempty"` // Shared table: time until the next hand is dealt
	Pace             float64              `json:"pace,omitempty"`         // Shared table: multiplier on every pause, so the site types reasons in step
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
	Acted      bool     `json:"acted,omitempty"` // LastAction was taken on the current street
	IsButton   bool     `json:"isButton"`
	Position   string   `json:"position"` // BTN, SB, BB, UTG, ... as the models are told
	Winnings   int      `json:"winnings"`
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

// TableNoticePayload says why the shared table is stopped. Kind is "closed", "cap",
// "outage", "saving", or "" when the table runs again.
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

// Turn numbers a hand's turns from 1; a turn's llm_thinking and llm_action share it.
// BudgetMs is how long the model has for this turn (client.TurnBudget); ElapsedMs is how
// long it has had so far: 0 on the live event, worked out per stream in a snapshot.
type LLMThinkingPayload struct {
	Turn       int       `json:"turn"`
	PlayerIdx  int       `json:"playerIdx"`
	PlayerName string    `json:"playerName"`
	BudgetMs   int       `json:"budgetMs"`
	ElapsedMs  int       `json:"elapsedMs"`
	Prompt     string    `json:"prompt,omitempty"`
	startedAt  time.Time // when the turn began; never sent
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

// ConvertGameState builds the spectator view; spectators see every hole card.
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
		}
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
	}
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

// ParseActionType reads an action name as the LLM service sends it (llm/schemas.py). ok is
// false for anything it does not know, which callers must treat as an illegal move rather
// than a fold.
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
