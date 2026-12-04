package stats

import (
	"time"

	"github.com/rizzwareengineer/no-LLMit/engine/history"
)

type Stats struct {
	GeneratedAt time.Time `json:"generated_at"`
	Scope       Scope     `json:"scope"`
	Models      []Model   `json:"models"`
	Seated      []string  `json:"seated,omitempty"`
	Tables      []Table   `json:"tables,omitempty"`
	Partial     bool      `json:"partial"`
}

type Table struct {
	Key    string       `json:"key"`
	Hands  int          `json:"hands"`
	Models []TableModel `json:"models"`
}

type TableModel struct {
	Name     string        `json:"name"`
	Hands    int           `json:"hands"`
	NetChips int           `json:"net_chips"`
	BB100    float64       `json:"bb100"`
	Vs       map[string]Vs `json:"vs"`
}

type Scope struct {
	BigBlind int `json:"big_blind"`
	Hands    int `json:"hands"`
}

type Model struct {
	Name             string              `json:"name"`
	Model            string              `json:"model"`
	Hands            int                 `json:"hands"`
	NetChips         int                 `json:"net_chips"`
	BB100            float64             `json:"bb100"`
	BB100CI          *[2]float64         `json:"bb100_ci"`
	AIEVBB100        float64             `json:"aiev_bb100"`
	VPIP             *float64            `json:"vpip"`
	PFR              *float64            `json:"pfr"`
	ThreeBet         *float64            `json:"three_bet"`
	AF               *float64            `json:"af"`
	CBet             *float64            `json:"cbet"`
	FoldToCBet       *float64            `json:"fold_to_cbet"`
	WTSD             *float64            `json:"wtsd"`
	WSD              *float64            `json:"wsd"`
	FoldCheckFree    *float64            `json:"fold_when_check_free"`
	MissRate         *float64            `json:"miss_rate"`
	BiggestPotWon    int                 `json:"biggest_pot_won"`
	BiggestPotLost   int                 `json:"biggest_pot_lost"`
	ByPosition       map[string]Position `json:"by_position"`
	CumulativeBB     [][2]float64        `json:"cumulative_bb"`
	CumulativeAIEVBB [][2]float64        `json:"cumulative_aiev_bb"`
	Vs               map[string]Vs       `json:"vs"`
}

type Position struct {
	Hands int      `json:"hands"`
	VPIP  *float64 `json:"vpip"`
	PFR   *float64 `json:"pfr"`
	BB100 float64  `json:"bb100"`
}

type Vs struct {
	Pots     int `json:"pots"`
	NetChips int `json:"net_chips"`
	Hands    int `json:"hands"`
}

func Compute(hands []history.HandRecord) Stats {
	s, _ := ComputeWithTimeline(hands)
	return s
}

func ComputeWithTimeline(hands []history.HandRecord) (Stats, Timeline) {
	projected := make([]Hand, len(hands))
	for i, h := range hands {
		projected[i] = Project(h)
	}
	return ComputeHands(projected)
}

func ComputeHands(hands []Hand) (Stats, Timeline) {
	b := NewBuilder(Blinds(hands)...)
	for _, h := range hands {
		b.Add(h)
	}
	return b.Stats(), b.Timeline()
}
