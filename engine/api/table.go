package api

import (
	"cmp"
	"context"
	"crypto/rand"
	"encoding/hex"
	"fmt"
	"log"
	"math"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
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
}

func (c tableConfig) key() string {
	return fmt.Sprintf("%d-%d-%dbb", c.SmallBlind, c.BigBlind, c.Depth)
}

func (c tableConfig) startingStack() int { return c.Depth * c.BigBlind }

var defaultTables = []tableConfig{{1, 2, 200}, {5, 10, 200}, {25, 50, 200}, {100, 200, 200}}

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

const callsPerTurn = 2

const defaultDailyCallCap = 5000

type floor struct {
	mu           sync.Mutex
	dailyCallCap int
	calls        int
	held         int
	callsDay     string
	tableCalls   map[string]int
	pace         atomic.Uint64
	turnBudget   time.Duration

	openHour  int
	closeHour int
	hoursZone *time.Location

	saves sync.WaitGroup
}

func (f *floor) beginSave(ctx context.Context) bool {
	f.mu.Lock()
	defer f.mu.Unlock()
	if ctx.Err() != nil {
		return false
	}
	f.saves.Add(1)
	return true
}

func (f *floor) waitForSaves() {
	f.mu.Lock()
	f.mu.Unlock()
	f.saves.Wait()
}

func newFloor(c Config) *floor {
	f := &floor{dailyCallCap: c.DailyCallCap, openHour: c.OpenHour, closeHour: c.CloseHour, hoursZone: c.Zone}
	f.setPace(c.Pace)
	if f.hoursZone != nil {
		log.Printf("Table hours: %d to %d %s", f.openHour, f.closeHour, f.hoursZone)
	}
	return f
}

func (f *floor) reserve(day, key string) bool {
	f.mu.Lock()
	defer f.mu.Unlock()
	if f.callsDay != day {
		f.callsDay, f.calls, f.held, f.tableCalls = day, 0, 0, nil
	}
	if f.calls+f.held+callsPerTurn > f.dailyCallCap {
		return false
	}
	f.calls++
	f.countTable(key)
	f.held += callsPerTurn - 1
	return true
}

func (f *floor) settle(day, key string, retried bool) {
	f.mu.Lock()
	defer f.mu.Unlock()
	if f.callsDay != day || f.held < callsPerTurn-1 {
		return
	}
	f.held -= callsPerTurn - 1
	if retried {
		f.calls++
		f.countTable(key)
	}
}

func (f *floor) countTable(key string) {
	if f.tableCalls == nil {
		f.tableCalls = map[string]int{}
	}
	f.tableCalls[key]++
}

func (t *Table) reserve(day string) bool { return t.floor.reserve(day, t.cfg.key()) }

func (t *Table) settle(day string, retried bool) { t.floor.settle(day, t.cfg.key(), retried) }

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

	id        string
	saver     handSaver
	saveWait  time.Duration
	onSaved   func(history.HandRecord)
	recorder  *handRecorder
	rebought  []int
	promptVer string
	provider  string
	prompts   map[string]client.PromptInfo

	now   func() time.Time
	pause func(time.Duration)

	seated []string
}

func NewTable(h *hub, f *floor, cfg tableConfig, index int, saver handSaver, onSaved func(history.HandRecord)) *Table {
	idBytes := make([]byte, 8)
	rand.Read(idBytes)
	return &Table{
		id:       "tbl_" + hex.EncodeToString(idBytes),
		hub:      h,
		floor:    f,
		cfg:      cfg,
		index:    index,
		saver:    saver,
		saveWait: firstSaveWait,
		onSaved:  onSaved,
		now:      time.Now,
		pause:    time.Sleep,
	}
}

func (t *Table) isOpen() bool {
	if t.hoursZone == nil {
		return true
	}
	h := t.now().In(t.hoursZone).Hour()
	return h >= t.openHour && h < t.closeHour
}

func (f *floor) nextOpen(now time.Time) time.Time {
	now = now.In(f.hoursZone)
	open := time.Date(now.Year(), now.Month(), now.Day(), f.openHour, 0, 0, 0, f.hoursZone)
	if !open.After(now) {
		open = open.AddDate(0, 0, 1)
	}
	return open
}

func (t *Table) setNotice(n TableNoticePayload) {
	t.notice = n
	t.publish(ServerMessage{Type: MsgTableNotice, Payload: n})
}

func (t *Table) waitForOpenHours() {
	closed := false
	for !t.isOpen() {
		if !closed {
			closed = true
			log.Printf("Table %s closed for the day (open %d to %d %s)", t.cfg.key(), t.openHour, t.closeHour, t.hoursZone)
			t.mu.Lock()
			t.setNotice(TableNoticePayload{
				Kind:      NoticeClosed,
				Message:   "The table is closed.",
				ReopensAt: t.nextOpen(t.now()).Format(time.RFC3339),
			})
			t.mu.Unlock()
		}
		t.pause(10 * time.Second)
	}
	if closed {
		log.Printf("Table %s open", t.cfg.key())
		t.mu.Lock()
		if t.notice.Kind == NoticeClosed {
			t.setNotice(TableNoticePayload{})
		}
		t.mu.Unlock()
	}
}

type TableUsage struct {
	CallsToday   int    `json:"callsToday"`
	DailyCallCap int    `json:"dailyCallCap"`
	Open         bool   `json:"open"`
	OpenHour     int    `json:"openHour"`
	CloseHour    int    `json:"closeHour"`
	Timezone     string `json:"timezone,omitempty"`
	Spectators   int    `json:"spectators"`
}

type TableCalls struct {
	CallsToday int `json:"callsToday"`
}

func (t *Table) Calls() TableCalls {
	t.floor.mu.Lock()
	defer t.floor.mu.Unlock()
	if t.callsDay != t.now().UTC().Format("2006-01-02") {
		return TableCalls{}
	}
	return TableCalls{CallsToday: t.tableCalls[t.cfg.key()]}
}

func (t *Table) Usage() TableUsage {
	t.floor.mu.Lock()
	calls := t.calls
	if t.callsDay != t.now().UTC().Format("2006-01-02") {
		calls = 0
	}
	t.floor.mu.Unlock()
	u := TableUsage{
		CallsToday:   calls,
		DailyCallCap: t.dailyCallCap,
		Open:         t.isOpen(),
		OpenHour:     t.openHour,
		CloseHour:    t.closeHour,
		Spectators:   int(t.hub.open.Load()),
	}
	if t.hoursZone != nil {
		u.Timezone = t.hoursZone.String()
	}
	return u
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

func (f *floor) Pace() float64                       { return math.Float64frombits(f.pace.Load()) }
func (f *floor) setPace(p float64)                   { f.pace.Store(math.Float64bits(p)) }
func (f *floor) paced(d time.Duration) time.Duration { return time.Duration(float64(d) * f.Pace()) }

func (t *Table) sleep(d time.Duration) {
	t.pause(t.paced(d))
}

func (t *Table) waitForBudget() string {
	for {
		day := t.now().UTC().Format("2006-01-02")
		spent := t.reserve(day)
		t.mu.Lock()
		if spent {
			if t.notice.Kind == NoticeCap {
				t.setNotice(TableNoticePayload{})
				log.Printf("Daily call cap reset, table %s resumed", t.cfg.key())
			}
			t.mu.Unlock()
			return day
		}
		if t.notice.Kind != NoticeCap {
			log.Printf("Daily call cap reached (%d), table %s stopped", t.dailyCallCap, t.cfg.key())
			t.setNotice(TableNoticePayload{
				Kind:      NoticeCap,
				Message:   "Daily LLM call limit reached.",
				ReopensAt: t.now().UTC().Truncate(24 * time.Hour).Add(24 * time.Hour).Format(time.RFC3339),
			})
		}
		t.mu.Unlock()
		t.pause(10 * time.Second)
	}
}

func (t *Table) Run(ctx context.Context) {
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
	if record.Config.PromptVersion == "" || record.Config.Provider == "" {
		if err := t.attachSystemPrompt(&h); err != nil {
			log.Printf("Hand #%d: no prompt version or provider known yet: %v", t.gs.HandNumber, err)
		}
	}
	if _, toSupabase := t.saver.(*supabaseSaver); toSupabase && h.Record.Config.Provider == "mock" {
		return false
	}
	t.saveWithRetry(ctx, h)
	return false
}

func (t *Table) settleStreet() bool {
	if t.gs.IsHandComplete() || t.gs.IsWaitingForAction() || !t.gs.NeedToAdvanceStreet() {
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

func cardsToCome(gs *game.GameState) bool {
	return RunningOut(gs) && gs.Street != game.StreetRiver
}

func (t *Table) advanceStreet() {
	if err := t.gs.AdvanceStreet(); err != nil {
		log.Printf("Error advancing street: %v", err)
	}
	if t.gs.IsHandComplete() {
		t.nextHandAt = time.Now().Add(t.paced(postActionDelay + nextHandDelay))
	}
}

var askLLM = client.GetLLMDecision
var renderPrompt = client.RenderPrompt

func (t *Table) playTurn(day string) {
	t.mu.Lock()
	playerIdx := t.gs.CurrentPlayerIdx
	playerName := t.gs.Players[playerIdx].Name
	validActions := buildLLMValidActions(t.gs)
	req := buildDecisionRequest(t.gs, validActions)
	t.mu.Unlock()
	prompt, err := renderPrompt(req)
	if err != nil {
		log.Printf("%s: no prompt for the stream before the reply: %v", t.cfg.key(), err)
	}
	t.mu.Lock()
	t.recorder.beginDecision(t.gs, validActions)
	t.turns++
	turnNum := t.turns
	thinking := ServerMessage{Type: MsgLLMThinking, Payload: LLMThinkingPayload{
		Turn: turnNum, PlayerIdx: playerIdx, PlayerName: playerName,
		BudgetMs: int(t.turnBudget.Milliseconds()), startedAt: time.Now(), Prompt: prompt,
	}}
	t.turn, t.turnApplied = &thinking, false
	t.publish(thinking)
	t.mu.Unlock()

	start := time.Now()
	turn := decideLLMTurn(t.gs, func() (*client.LLMDecisionResponse, error) { return askLLM(req, t.turnBudget) })
	turn.prompt = prompt
	decision := turn.decision
	if decision.PromptVersion != "" {
		t.mu.Lock()
		t.promptVer, t.provider = decision.PromptVersion, decision.Provider
		t.mu.Unlock()
	}
	log.Printf("%s: %s: %s %d (%dms)", t.cfg.key(), playerName, decision.Action, decision.Amount, time.Since(start).Milliseconds())
	if remaining := t.paced(thinkingDuration) - time.Since(start); remaining > 0 {
		time.Sleep(remaining)
	}

	t.settle(day, decision.Retried)
	t.mu.Lock()
	reason := decision.Reason
	if turn.fallback {
		reason = ""
	}
	whole := LLMActionPayload{
		Turn:       turnNum,
		PlayerIdx:  playerIdx,
		PlayerName: playerName,
		Action:     turn.applied.Type,
		Amount:     turn.applied.Amount,
		Reason:     reason,
		Prompt:     cmp.Or(decision.Prompt, prompt),
		Reply:      decision.Raw,
		Status:     turn.status(),
		Retried:    decision.Retried,
	}
	live := whole
	if live.Prompt == prompt {
		live.Prompt = ""
	}
	acted := ServerMessage{Type: MsgLLMAction, Payload: live}
	t.turn = &ServerMessage{Type: MsgLLMAction, Payload: whole}
	t.publish(acted)
	t.mu.Unlock()

	reasoning := time.Duration(len(reason))*25*time.Millisecond + 200*time.Millisecond
	t.sleep(min(max(reasoning, minReasoning), maxReasoning))

	t.mu.Lock()
	*t.gs = *turn.next
	t.recorder.endDecision(turn)
	if t.gs.NeedToAdvanceStreet() && !cardsToCome(t.gs) {
		t.advanceStreet()
	}
	t.turnApplied = true
	t.publish(ServerMessage{Type: MsgGameState})
	t.mu.Unlock()

	t.showWinChances()
	t.sleep(postActionDelay)
}

type llmTurn struct {
	decision       *client.LLMDecisionResponse
	next           *game.GameState
	applied        history.AppliedAction
	serviceErr     bool
	fallback       bool
	rejected       bool
	fallbackReason string
	err            string
	prompt         string
	decidedAt      time.Time
}

func (t llmTurn) status() string {
	switch {
	case t.serviceErr || t.decision == nil || t.decision.Status == "":
		return history.StatusServiceError
	case t.rejected:
		return history.StatusEngineRejected
	}
	return t.decision.Status
}

func decideLLMTurn(gs *game.GameState, ask func() (*client.LLMDecisionResponse, error)) llmTurn {
	idx := gs.CurrentPlayerIdx
	name := gs.Players[idx].Name
	d, err := ask()
	decidedAt := time.Now().UTC()
	if err != nil {
		log.Printf("❌ LLM ERROR for %s: %v", name, err)
		next := fallbackAction(gs, idx)
		return llmTurn{
			decision:       &client.LLMDecisionResponse{Status: history.StatusServiceError},
			next:           next,
			applied:        appliedAction(next, idx),
			serviceErr:     true,
			fallback:       true,
			fallbackReason: "the LLM service failed: " + err.Error(),
			err:            err.Error(),
			decidedAt:      decidedAt,
		}
	}
	turn := llmTurn{decision: d, decidedAt: decidedAt}
	next, reason := checkLLMDecision(gs, idx, d)
	switch {
	case d.Status != history.StatusOK:
		log.Printf("%s: %s (%s), falling back", name, d.Status, d.Error)
		turn.fallbackReason = serviceFallbackReason(d)
	case reason != "":
		log.Printf("%s: service returned an unplayable move (%s), falling back", name, reason)
		turn.rejected = true
		turn.fallbackReason = fmt.Sprintf("the engine rejected %s %d: %s", d.Action, d.Amount, reason)
	}
	if d.Status != history.StatusOK || reason != "" {
		next, turn.fallback = fallbackAction(gs, idx), true
	}
	turn.next, turn.applied = next, appliedAction(next, idx)
	return turn
}

func serviceFallbackReason(d *client.LLMDecisionResponse) string {
	if d.Status == "" {
		return "the LLM service returned no status"
	}
	why := d.Error
	if n := len(d.Attempts); why == "" && n > 0 && d.Attempts[n-1].Problem != nil {
		why = *d.Attempts[n-1].Problem
	}
	if why == "" {
		return "the LLM service returned status " + d.Status
	}
	return "the LLM service returned status " + d.Status + ": " + why
}

func checkLLMDecision(gs *game.GameState, idx int, d *client.LLMDecisionResponse) (*game.GameState, string) {
	actionType, ok := ParseActionType(d.Action)
	if !ok {
		return nil, fmt.Sprintf("%q is not a legal action", d.Action)
	}
	next, err := gs.TryAction(game.Action{Type: actionType, Amount: d.Amount, PlayerIdx: idx})
	if err != nil {
		return nil, err.Error()
	}
	parsed := &history.ParsedAction{Action: d.Action, Amount: d.Amount}
	if applied := appliedAction(next, idx); !agrees(parsed, applied) {
		return nil, fmt.Sprintf("the engine would have played %s %d", applied.Type, applied.Amount)
	}
	return next, ""
}

func fallbackAction(gs *game.GameState, idx int) *game.GameState {
	if next, err := gs.TryAction(game.Action{Type: game.ActionCheck, PlayerIdx: idx}); err == nil {
		return next
	}
	next, _ := gs.TryAction(game.Action{Type: game.ActionFold, PlayerIdx: idx})
	return next
}

func buildLLMValidActions(gs *game.GameState) []game.LLMValidAction {
	validActions := gs.GetValidActions()
	var llmActions []game.LLMValidAction
	player := gs.Players[gs.CurrentPlayerIdx]

	for _, va := range validActions {
		llmAction := game.LLMValidAction{Type: va.Type.String()}
		switch va.Type {
		case game.ActionCall:
			llmAction.Amount = va.MinAmount
		case game.ActionRaise:
			llmAction.Type = gs.RaiseName()
			llmAction.Min = va.MinAmount
			llmAction.Max = va.MaxAmount
		case game.ActionAllIn:
			if toCall := gs.CurrentBet - player.CurrentBet; toCall >= player.Stack {
				llmActions = append(llmActions, game.LLMValidAction{Type: "CALL", Amount: player.Stack})
			}
			llmAction.Amount = va.MaxAmount
		}
		llmActions = append(llmActions, llmAction)
	}

	return llmActions
}
