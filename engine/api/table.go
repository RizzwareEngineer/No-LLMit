package api

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"log"
	"regexp"
	"strconv"
	"strings"
	"time"

	"github.com/rizzwareengineer/no-LLMit/engine/client"
	"github.com/rizzwareengineer/no-LLMit/engine/game"
	"github.com/rizzwareengineer/no-LLMit/engine/history"
	"github.com/rizzwareengineer/no-LLMit/engine/store"
)

const (
	buttonCardDelay   = 2 * time.Second
	buttonWinnerDelay = 5 * time.Second
	thinkingDuration  = 5 * time.Second
	minReasoning      = 5 * time.Second
	maxReasoning      = 10 * time.Second
	postActionDelay   = 5 * time.Second
	nextHandDelay     = 7 * time.Second
)

type tableConfig struct {
	SmallBlind, BigBlind, Depth int
	Off                         bool
}

func (c tableConfig) key() string {
	return fmt.Sprintf("%d-%d-%dbb", c.SmallBlind, c.BigBlind, c.Depth)
}

func (c tableConfig) startingStack() int { return c.Depth * c.BigBlind }

var defaultTables = []tableConfig{
	{SmallBlind: 1, BigBlind: 2, Depth: 200, Off: true},
	{SmallBlind: 5, BigBlind: 10, Depth: 200},
	{SmallBlind: 25, BigBlind: 50, Depth: 200, Off: true},
	{SmallBlind: 100, BigBlind: 200, Depth: 200, Off: true},
}

const maxStartingStack = 1_000_000_000

var tableItem = regexp.MustCompile(`^(\d{1,9})/(\d{1,9}):(\d{1,9})$`)

func parseTables(v string) ([]tableConfig, error) {
	if strings.TrimSpace(v) == "" {
		return nil, fmt.Errorf("no tables listed")
	}
	var out []tableConfig
	seen := map[string]bool{}
	for _, item := range strings.Split(v, ",") {
		item = strings.Join(strings.Fields(item), "")
		if item == "" {
			return nil, fmt.Errorf("an empty entry (a stray comma)")
		}
		m := tableItem.FindStringSubmatch(item)
		if m == nil {
			return nil, fmt.Errorf("%q is not SB/BB:DEPTH", item)
		}
		c := tableConfig{}
		c.SmallBlind, _ = strconv.Atoi(m[1])
		c.BigBlind, _ = strconv.Atoi(m[2])
		c.Depth, _ = strconv.Atoi(m[3])
		switch {
		case c.SmallBlind < 1 || c.BigBlind <= c.SmallBlind:
			return nil, fmt.Errorf("%q: the small blind must be 1 or more and below the big blind", item)
		case c.Depth < 1:
			return nil, fmt.Errorf("%q: the depth must be 1 bb or more", item)
		case c.Depth > maxStartingStack/c.BigBlind:
			return nil, fmt.Errorf("%q: the starting stack is over %d chips", item, maxStartingStack)
		case seen[c.key()]:
			return nil, fmt.Errorf("%q is listed twice", item)
		}
		seen[c.key()] = true
		out = append(out, c)
	}
	return out, nil
}

const defaultDailyCallCap = 5000

type modelService interface {
	Seated() ([]string, time.Duration, error)
	RenderPrompt(client.DecisionRequest) (string, error)
	Decide(client.DecisionRequest, time.Duration) (*client.LLMDecisionResponse, error)
	Usage() (json.RawMessage, error)
}

type Table struct {
	gs           *game.GameState
	hub          *hub
	buttonCards  []ButtonCardPayload
	buttonWinner *ButtonWinnerPayload
	turn         *TurnPayload
	turns        int
	nextHandAt   time.Time
	notice       TableNoticePayload

	floor *floor
	cfg   tableConfig
	index int

	id          string
	models      modelService
	saver       store.HandSaver
	waitToRetry func(context.Context, time.Duration)
	onSaved     func(history.HandRecord)
	recorder    *handRecorder
	rebought    []int
	promptInfo  client.PromptInfo

	now   func() time.Time
	pause func(time.Duration)

	seated []string
}

func NewTable(h *hub, f *floor, cfg tableConfig, index int, models modelService, saver store.HandSaver, onSaved func(history.HandRecord)) *Table {
	idBytes := make([]byte, 8)
	rand.Read(idBytes)
	if cfg.Off {
		h.publishTable(cfg.key(), index, TablePayload{
			Off:           true,
			StartingStack: cfg.startingStack(),
			State:         GameStatePayload{Stakes: StakesPayload{cfg.SmallBlind, cfg.BigBlind}, Players: []PlayerStatePayload{}, CommunityCards: []string{}},
			ButtonCards:   []ButtonCardPayload{},
		})
	}
	return &Table{
		id:          "tbl_" + hex.EncodeToString(idBytes),
		hub:         h,
		floor:       f,
		cfg:         cfg,
		index:       index,
		models:      models,
		saver:       saver,
		waitToRetry: waitOrStop,
		onSaved:     onSaved,
		now:         time.Now,
		pause:       time.Sleep,
	}
}

func (t *Table) setNotice(n TableNoticePayload) {
	t.notice = n
	t.publish()
}

func (t *Table) publish() {
	row := TablePayload{
		StartingStack: t.cfg.startingStack(),
		State:         ConvertGameState(t.gs),
		Turn:          t.turn,
		ButtonCards:   append([]ButtonCardPayload{}, t.buttonCards...),
		ButtonWinner:  t.buttonWinner,
	}
	row.State.Pace = t.floor.pace
	if t.notice.Kind != "" {
		row.Notice = &t.notice
	}
	if t.gs.IsHandComplete() && time.Now().Before(t.nextHandAt) {
		row.State.NextHandAt = t.nextHandAt.UnixMilli()
	}
	t.hub.publishTable(t.cfg.key(), t.index, row)
}

func (t *Table) sleep(d time.Duration) {
	t.pause(t.floor.paced(d))
}

func (t *Table) Run(ctx context.Context) {
	if t.cfg.Off {
		return
	}
	t.startGame()
	for ctx.Err() == nil {
		t.playHand(ctx)
	}
}

func (t *Table) startGame() {
	t.gs = game.NewGame(game.GameConfig{
		PlayerNames:   t.seated,
		StartingStack: t.cfg.startingStack(),
		Stakes:        game.Stakes{SmallBlind: t.cfg.SmallBlind, BigBlind: t.cfg.BigBlind},
		Seed:          t.floor.seed,
	})
	cards := t.gs.DetermineButton()
	log.Printf("Shared table %s created: %s", t.cfg.key(), t.id)
	t.publish()

	for _, bc := range cards {
		t.buttonCards = append(t.buttonCards, ButtonCardPayload{PlayerName: bc.PlayerName, Card: bc.Card})
		t.publish()
		t.sleep(buttonCardDelay)
	}

	t.buttonWinner = &ButtonWinnerPayload{PlayerName: t.gs.Players[t.gs.ButtonIdx].Name}
	log.Printf("%s: button goes to %s", t.cfg.key(), t.buttonWinner.PlayerName)
	t.publish()
	t.sleep(buttonWinnerDelay)
}

func lineup(models modelService) ([]string, time.Duration) {
	budget := client.DefaultTurnBudget
	seated := seatedPlayers(func() ([]string, error) {
		names, b, err := models.Seated()
		budget = b
		return names, err
	}, lineupWait)
	return seated, budget
}

const lineupWait = 5 * time.Second

func (t *Table) seatLineup(lineup []string) {
	if !t.cfg.Off {
		t.seated = rotated(lineup, t.index)
	}
}

func rotated(seated []string, n int) []string {
	n %= len(seated)
	return append(append([]string{}, seated[n:]...), seated[:n]...)
}

func seatedPlayers(fetch func() ([]string, error), wait time.Duration) []string {
	for i := 1; ; i++ {
		names, err := fetch()
		if err == nil && len(names) < 2 {
			err = fmt.Errorf("only %d seated", len(names))
		}
		if err == nil {
			log.Printf("Lineup: %v", names)
			return names
		}
		if i%12 == 0 {
			log.Printf("!!! Lineup unavailable after %d tries (%v); waiting for the LLM service", i, err)
		}
		time.Sleep(wait)
	}
}

func (t *Table) dealHand() (handStart, error) {
	t.rebought = append(t.rebought, t.gs.RebuyBrokePlayers(t.cfg.startingStack())...)
	start := startOf(t.gs)
	if err := t.gs.StartHand(); err != nil {
		return start, err
	}
	t.recorder = newHandRecorder(t.gs, t.id, t.cfg.key(), t.rebought)
	t.recorder.record.Config.StartingStack, t.recorder.record.Config.EngineCommit = t.cfg.startingStack(), t.floor.engineCommit
	t.buttonCards = nil
	t.buttonWinner = nil
	t.turn, t.turns = nil, 0
	if t.notice.Kind == NoticeOutage {
		t.notice = TableNoticePayload{}
	}
	log.Printf("%s: started hand #%d", t.cfg.key(), t.gs.HandNumber)
	t.publish()
	return start, nil
}

func (t *Table) playHand(ctx context.Context) {
	t.waitForOpenHours()

	start, err := t.dealHand()
	if err != nil {
		log.Printf("Could not start hand: %v", err)
		time.Sleep(5 * time.Second)
		return
	}

	t.playStreets()
	t.endHand(ctx, start)
}

func (t *Table) playStreets() {
	if streetDue(t.gs) {
		t.sleep(postActionDelay)
	}
	playOut(t.gs, t.settleStreet, func() error {
		t.playTurn(t.waitForBudget())
		return nil
	})
}

func playOut(gs *game.GameState, settleStreet func(), takeTurn func() error) error {
	for settled := 0; ; {
		switch {
		case settled < 5 && streetDue(gs):
			settleStreet()
			settled++
		case gs.IsHandComplete() || !gs.IsWaitingForAction():
			return nil
		default:
			if err := takeTurn(); err != nil {
				return err
			}
		}
	}
}

func (t *Table) endHand(ctx context.Context, start handStart) {
	if !t.gs.IsHandComplete() {
		log.Printf("Hand #%d stalled on %s with nobody to act; its chips go back and a new hand is dealt", t.gs.HandNumber, t.gs.Street)
		t.recorder = nil
		start.restore(t.gs)
		t.publish()
		t.sleep(nextHandDelay)
		return
	}
	if t.saveHand(ctx) {
		wait := t.floor.paced(outagePause)
		start.restore(t.gs)
		t.nextHandAt = time.Now().Add(wait)
		t.notice = TableNoticePayload{
			Kind:      NoticeOutage,
			Message:   "The models can't be reached, so that hand doesn't count.",
			ReopensAt: t.nextHandAt.UTC().Format(time.RFC3339),
		}
		t.publish()
		time.Sleep(wait)
		return
	}
	t.rebought = nil
	if wait := time.Until(t.nextHandAt); wait > 0 {
		time.Sleep(wait)
	}
}

const outagePause = 5 * time.Minute

type handStart struct {
	stacks, winnings []int
	button           int
}

func startOf(gs *game.GameState) handStart {
	s := handStart{button: gs.ButtonIdx}
	for _, p := range gs.Players {
		s.stacks = append(s.stacks, p.Stack)
		s.winnings = append(s.winnings, p.Winnings)
	}
	return s
}

func (s handStart) restore(gs *game.GameState) {
	for i := range gs.Players {
		gs.Players[i].Stack = s.stacks[i]
		gs.Players[i].Winnings = s.winnings[i]
	}
	gs.ButtonIdx = s.button
	gs.ClearHand()
}

func outage(r history.HandRecord) bool {
	failed := false
	for _, a := range r.Actions {
		switch a.Status {
		case history.StatusOK:
			return false
		case history.StatusTimeout, history.StatusAPIError, history.StatusServiceError:
			failed = true
		}
	}
	return failed
}

func (t *Table) saveHand(ctx context.Context) (voided bool) {
	if t.recorder.promptInfo.PromptVersion == "" {
		t.recorder.promptInfo = t.promptInfo
	}
	info := t.recorder.promptInfo
	record, prompts := t.recorder.finish(t.gs)
	t.recorder = nil
	if outage(record) {
		log.Printf("Hand #%d voided: no playable reply, and a call failed or timed out", t.gs.HandNumber)
		return true
	}
	if !t.floor.beginSave(ctx) {
		log.Printf("!!! Hand #%d not saved: the engine is stopping", t.gs.HandNumber)
		return false
	}
	defer t.floor.endSave()
	t.saveWithRetry(ctx, store.Hand{Record: record, Prompts: prompts, SystemPrompt: info.SystemPrompt, Settings: info.Settings})
	return false
}

func (t *Table) settleStreet() {
	t.advanceStreet()
	t.publish()
	if !t.gs.IsHandComplete() {
		t.sleep(postActionDelay)
	}
}

func streetDue(gs *game.GameState) bool {
	return !gs.IsHandComplete() && !gs.IsWaitingForAction() && gs.NeedToAdvanceStreet()
}

func streetDueAfterAction(gs *game.GameState) bool {
	return gs.NeedToAdvanceStreet() && !(RunningOut(gs) && gs.Street != game.StreetRiver)
}

func (t *Table) advanceStreet() {
	t.gs.AdvanceStreet()
	if t.gs.IsHandComplete() {
		t.nextHandAt = time.Now().Add(t.floor.paced(postActionDelay + nextHandDelay))
	}
}
