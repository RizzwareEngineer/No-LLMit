package api

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"fmt"
	"log"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/rizzwareengineer/no-LLMit/engine/client"
	"github.com/rizzwareengineer/no-LLMit/engine/game"
	"github.com/rizzwareengineer/no-LLMit/engine/history"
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

type Table struct {
	mu           sync.Mutex
	gs           *game.GameState
	hub          *hub
	buttonCards  []ButtonCardPayload
	buttonWinner *ButtonWinnerPayload
	turn         *ServerMessage
	turns        int
	turnApplied  bool
	nextHandAt   time.Time
	notice       TableNoticePayload

	*floor
	cfg   tableConfig
	index int

	id          string
	saver       handSaver
	waitToRetry func(context.Context, time.Duration) bool
	onSaved     func(history.HandRecord)
	recorder    *handRecorder
	rebought    []int
	promptVer   string
	provider    string

	now   func() time.Time
	pause func(time.Duration)

	seated []string
}

func NewTable(h *hub, f *floor, cfg tableConfig, index int, saver handSaver, onSaved func(history.HandRecord)) *Table {
	idBytes := make([]byte, 8)
	rand.Read(idBytes)
	if cfg.Off {
		h.publish(cfg.key(), &tableSnap{
			index:         index,
			Off:           true,
			StartingStack: cfg.startingStack(),
			State:         GameStatePayload{Stakes: StakesPayload{cfg.SmallBlind, cfg.BigBlind}, Players: []PlayerStatePayload{}, CommunityCards: []string{}},
		}, nil)
	}
	return &Table{
		id:          "tbl_" + hex.EncodeToString(idBytes),
		hub:         h,
		floor:       f,
		cfg:         cfg,
		index:       index,
		saver:       saver,
		waitToRetry: waitOrStop,
		onSaved:     onSaved,
		now:         time.Now,
		pause:       time.Sleep,
	}
}

func (t *Table) setNotice(n TableNoticePayload) {
	t.notice = n
	t.publish(ServerMessage{Type: MsgTableNotice, Payload: n})
}

func (t *Table) publish(msgs ...ServerMessage) {
	snap := &tableSnap{
		index:         t.index,
		StartingStack: t.cfg.startingStack(),
		State:         ConvertGameState(t.gs),
		Turn:          t.turn,
		TurnApplied:   t.turnApplied,
		ButtonCards:   append([]ButtonCardPayload{}, t.buttonCards...),
		ButtonWinner:  t.buttonWinner,
	}
	snap.State.Pace = t.Pace()
	if t.notice.Kind != "" {
		n := t.notice
		snap.Notice = &n
	}
	if t.gs.IsHandComplete() {
		snap.nextHandAt = t.nextHandAt
	}
	for i := range msgs {
		if msgs[i].Type == MsgGameState {
			state := snap.State
			state.NextHandInMs = nextHandMs(snap.nextHandAt)
			msgs[i].Payload = state
		}
	}
	t.hub.publish(t.cfg.key(), snap, nil, msgs...)
}

func nextHandMs(at time.Time) int { return max(int(time.Until(at).Milliseconds()), 0) }

func (t *Table) sleep(d time.Duration) {
	t.pause(t.paced(d))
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
	t.mu.Lock()
	t.gs = game.NewGame(game.GameConfig{
		PlayerNames:   t.seated,
		StartingStack: t.cfg.startingStack(),
		Stakes:        game.Stakes{SmallBlind: t.cfg.SmallBlind, BigBlind: t.cfg.BigBlind},
		Seed:          fixtureSeed(),
	})
	cards := t.gs.DetermineButton()
	log.Printf("Shared table %s created: %s", t.cfg.key(), t.gs.ID)
	t.publish(ServerMessage{Type: MsgGameState})
	t.mu.Unlock()

	for _, bc := range cards {
		t.mu.Lock()
		payload := ButtonCardPayload{PlayerIdx: bc.PlayerIdx, PlayerName: bc.PlayerName, Card: bc.Card}
		t.buttonCards = append(t.buttonCards, payload)
		t.publish(ServerMessage{Type: MsgButtonCard, Payload: payload})
		t.mu.Unlock()
		t.sleep(buttonCardDelay)
	}

	t.mu.Lock()
	t.buttonWinner = &ButtonWinnerPayload{PlayerIdx: t.gs.ButtonIdx, PlayerName: t.gs.Players[t.gs.ButtonIdx].Name}
	log.Printf("%s: button goes to %s", t.cfg.key(), t.buttonWinner.PlayerName)
	t.publish(ServerMessage{Type: MsgButtonWinner, Payload: *t.buttonWinner})
	t.mu.Unlock()
	t.sleep(buttonWinnerDelay)
}

func fixtureSeed() int64 {
	seed, _ := strconv.ParseInt(os.Getenv("FIXTURE_SEED"), 10, 64)
	return seed
}

func lineup(saver handSaver) ([]string, time.Duration) {
	session := 0
	if fs, ok := saver.(*fileSaver); ok {
		hands, err := loadHandFile(filepath.Join(fs.dir, "hands.jsonl"))
		if err != nil {
			log.Printf("Lineup: reading local hands: %v", err)
		}
		ids := map[string]bool{}
		for _, h := range hands {
			ids[h.TableID] = true
		}
		session = len(ids)
	}
	budget := client.DefaultTurnBudget
	seated := seatedPlayers(func() ([]string, error) {
		names, b, err := client.GetSeated(session)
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
	t.mu.Lock()
	defer t.mu.Unlock()
	t.rebought = append(t.rebought, t.gs.RebuyBrokePlayers(t.cfg.startingStack())...)
	start := startOf(t.gs)
	if err := t.gs.StartHand(); err != nil {
		return start, err
	}
	t.recorder = newHandRecorder(t.gs, t.id, t.cfg.key(), t.rebought)
	t.recorder.record.Config.StartingStack = t.cfg.startingStack()
	t.buttonCards = nil
	t.buttonWinner = nil
	t.turn, t.turnApplied, t.turns = nil, false, 0
	if t.notice.Kind == NoticeOutage {
		t.setNotice(TableNoticePayload{})
	}
	log.Printf("%s: started hand #%d", t.cfg.key(), t.gs.HandNumber)
	t.publish(ServerMessage{Type: MsgHandStart}, ServerMessage{Type: MsgGameState})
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
	for settled := 0; ; {
		t.mu.Lock()
		dealt := settled < 5 && t.settleStreet()
		complete := t.gs.IsHandComplete()
		done := complete || !t.gs.IsWaitingForAction()
		t.mu.Unlock()
		if dealt && !complete {
			settled++
			t.showWinChances()
			t.sleep(postActionDelay)
			continue
		}
		if done {
			return
		}
		t.playTurn(t.waitForBudget())
	}
}

func (t *Table) endHand(ctx context.Context, start handStart) {
	if !t.gs.IsHandComplete() {
		log.Printf("Hand #%d stalled on %s with nobody to act; its chips go back and a new hand is dealt", t.gs.HandNumber, t.gs.Street)
		t.mu.Lock()
		t.recorder = nil
		start.restore(t.gs)
		t.publish(ServerMessage{Type: MsgGameState})
		t.mu.Unlock()
		t.sleep(nextHandDelay)
		return
	}
	if t.saveHand(ctx) {
		wait := t.paced(outagePause)
		t.mu.Lock()
		start.restore(t.gs)
		t.nextHandAt = time.Now().Add(wait)
		t.notice = TableNoticePayload{
			Kind:      NoticeOutage,
			Message:   "The models can't be reached, so that hand doesn't count.",
			ReopensAt: t.nextHandAt.UTC().Format(time.RFC3339),
		}
		t.publish(ServerMessage{Type: MsgTableNotice, Payload: t.notice}, ServerMessage{Type: MsgGameState})
		t.mu.Unlock()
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
	record, prompts := t.recorder.finish(t.gs)
	t.recorder = nil
	if outage(record) {
		log.Printf("Hand #%d voided: no model call succeeded", t.gs.HandNumber)
		return true
	}
	if !t.floor.beginSave(ctx) {
		log.Printf("!!! Hand #%d not saved: the engine is stopping", t.gs.HandNumber)
		return false
	}
	defer t.floor.saves.Done()
	if record.Config.PromptVersion == "" {
		record.Config.PromptVersion = t.promptVer
	}
	if record.Config.Provider == "" {
		record.Config.Provider = t.provider
	}
	h := savedHand{Record: record, Prompts: prompts}
	t.saveWithRetry(ctx, h)
	return false
}

func (t *Table) settleStreet() bool {
	if !streetDue(t.gs) {
		return false
	}
	t.advanceStreet()
	t.publish(ServerMessage{Type: MsgGameState})
	return true
}

func (t *Table) showWinChances() {
	t.mu.Lock()
	snap := *t.gs
	snap.Players = slices.Clone(t.gs.Players)
	snap.CommunityCards = slices.Clone(t.gs.CommunityCards)
	t.mu.Unlock()
	if !WarmWinChances(&snap) {
		return
	}
	t.mu.Lock()
	defer t.mu.Unlock()
	if t.gs.HandNumber == snap.HandNumber && t.gs.Street == snap.Street && len(t.gs.CommunityCards) == len(snap.CommunityCards) {
		t.publish(ServerMessage{Type: MsgGameState})
	}
}

func streetDue(gs *game.GameState) bool {
	return !gs.IsHandComplete() && !gs.IsWaitingForAction() && gs.NeedToAdvanceStreet()
}

func streetDueAfterAction(gs *game.GameState) bool {
	return gs.NeedToAdvanceStreet() && !(RunningOut(gs) && gs.Street != game.StreetRiver)
}

func (t *Table) advanceStreet() {
	if err := t.gs.AdvanceStreet(); err != nil {
		log.Printf("Error advancing street: %v", err)
	}
	if t.gs.IsHandComplete() {
		t.nextHandAt = time.Now().Add(t.paced(postActionDelay + nextHandDelay))
	}
}
