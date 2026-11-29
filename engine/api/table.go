// The shared spectator tables: games that the server starts at boot, one per configured
// table (TABLES), each played forever in its own goroutine, watched or not, inside the opening
// hours and daily call cap they all share (floor). The server owns the clock, releasing each
// LLM turn on a timer and publishing it to the hub (stream.go), so everyone watches the same
// moment and late joiners get the current state. Started by server.go.
package api

import (
	"cmp"
	"crypto/rand"
	"encoding/hex"
	"fmt"
	"log"
	"math"
	"os"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/rizzwareengineer/no-LLMit/engine/client"
	"github.com/rizzwareengineer/no-LLMit/engine/game"
	"github.com/rizzwareengineer/no-LLMit/engine/history"
)

// Display pacing: every viewer sees each step at the moment the table publishes it.
const (
	buttonCardDelay   = 2 * time.Second
	buttonWinnerDelay = 5 * time.Second
	thinkingDuration  = 5 * time.Second  // minimum time "Thinking..." is shown
	minReasoning      = 5 * time.Second  // reasoning typewriter, 25ms per character
	maxReasoning      = 10 * time.Second //
	postActionDelay   = 5 * time.Second
	nextHandDelay     = 7 * time.Second
)

// tableConfig is one table's stakes and starting stack, in big blinds; the rebuy is the starting stack.
type tableConfig struct {
	SmallBlind, BigBlind, Depth int
}

// key names the table across restarts, e.g. "5-10-200bb": the stream and the stats key it by.
func (c tableConfig) key() string {
	return fmt.Sprintf("%d-%d-%dbb", c.SmallBlind, c.BigBlind, c.Depth)
}

func (c tableConfig) startingStack() int { return c.Depth * c.BigBlind }

var defaultTables = []tableConfig{{1, 2, 100}, {5, 10, 200}, {25, 50, 500}, {100, 200, 100}}

// maxStartingStack bounds a table's depth times its big blind, so chip sums stay far from overflow.
const maxStartingStack = 1_000_000_000

var tableItem = regexp.MustCompile(`^(\d{1,9})/(\d{1,9}):(\d{1,9})$`)

// parseTables reads TABLES: comma-separated SB/BB:DEPTH, depth in big blinds, e.g.
// "1/2:100, 5/10:200"; spaces anywhere are ignored. The small blind must be below the big,
// the depth 1 bb or more, and every table must differ from the others in stakes or depth.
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
		c.SmallBlind, _ = strconv.Atoi(m[1]) // at most 9 digits: always an int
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

// tablesFromEnv is TABLES, or defaultTables when it is unset or does not parse.
func tablesFromEnv() []tableConfig {
	v := os.Getenv("TABLES")
	if v == "" {
		return defaultTables
	}
	tables, err := parseTables(v)
	if err != nil {
		log.Printf("!!! Ignoring TABLES=%q (%v); playing the default tables", v, err)
		return defaultTables
	}
	return tables
}

// callsPerTurn is the most model calls one turn makes: the LLM service asks once more after
// an unreadable or illegal reply.
const callsPerTurn = 2

// floor is what every table shares: one daily call budget, the opening hours and the pace.
type floor struct {
	mu           sync.Mutex // guards the calls
	dailyCallCap int
	calls        int           // made on callsDay, or started: a turn counts its first call when it starts
	held         int           // kept back for the second call of turns still being played
	callsDay     string        // UTC, 2006-01-02
	pace         atomic.Uint64 // math.Float64bits of the multiplier on every pause; /dev/pace changes it while the tables run

	// Daily opening hours, e.g. 9 to 21 in America/New_York. hoursZone is nil when the
	// tables are always open.
	openHour  int
	closeHour int
	hoursZone *time.Location
}

func newFloor() *floor {
	f := &floor{
		dailyCallCap: envInt("DAILY_CALL_CAP", 5000),
		openHour:     envInt("TABLE_OPEN_HOUR", 0),
		closeHour:    envInt("TABLE_CLOSE_HOUR", 24),
	}
	f.setPace(envFloat("TABLE_PACE", 0.6))
	if zone := os.Getenv("TABLE_TIMEZONE"); zone != "" && f.closeHour > f.openHour {
		loc, err := time.LoadLocation(zone)
		if err != nil {
			log.Printf("Ignoring table hours: unknown TABLE_TIMEZONE %q", zone)
		} else {
			f.hoursZone = loc
			log.Printf("Table hours: %d to %d %s", f.openHour, f.closeHour, zone)
		}
	}
	return f
}

// reserve starts a turn on day (UTC, 2006-01-02) when the day's cap leaves room for the
// most calls it can make, and reports whether it did: the first call is counted, the second
// held until settle says whether the turn made it. So the tables together never go past the cap.
func (f *floor) reserve(day string) bool {
	f.mu.Lock()
	defer f.mu.Unlock()
	if f.callsDay != day {
		f.callsDay, f.calls, f.held = day, 0, 0
	}
	if f.calls+f.held+callsPerTurn > f.dailyCallCap {
		return false
	}
	f.calls++
	f.held += callsPerTurn - 1
	return true
}

// settle ends a turn reserve started on day: its held call is counted if the model was asked
// twice, else given back. A turn from a day that has since ended changes nothing: its calls
// were budgeted on that day.
func (f *floor) settle(day string, retried bool) {
	f.mu.Lock()
	defer f.mu.Unlock()
	if f.callsDay != day || f.held < callsPerTurn-1 {
		return
	}
	f.held -= callsPerTurn - 1
	if retried {
		f.calls++
	}
}

type Table struct {
	mu           sync.Mutex
	gs           *game.GameState
	hub          *hub
	buttonCards  []ButtonCardPayload
	buttonWinner *ButtonWinnerPayload
	turn         *ServerMessage // the last llm_thinking or llm_action this hand
	turns        int            // turns started this hand; the "turn" number of llm_thinking and llm_action
	turnApplied  bool           // turn is an llm_action already applied to the table
	nextHandAt   time.Time
	notice       TableNoticePayload // shown to everyone while the table is stopped; Kind "" when running
	budgetDay    string             // the UTC day waitForBudget reserved the next turn's calls on; "" when none is reserved

	*floor
	cfg   tableConfig
	index int // place in the configured order

	// Hand history: every finished hand is recorded and saved
	id           string // this table's session: new on every start, it names its saved hands
	saver        handSaver
	saveWait     time.Duration // first wait between save attempts; doubles each time
	onSaved      func(history.HandRecord)
	recorder     *handRecorder
	rebought     []int  // seats topped up for the hand being played, or for a voided one: flagged on the next saved hand
	promptVer    string // version of the cached system prompt
	systemPrompt string

	// time.Now and time.Sleep for the closed-hours and call-cap waits and the paced sleeps; a test swaps in a fake clock.
	now   func() time.Time
	pause func(time.Duration)

	seated []string // the lineup, from lineup(); set before Run
}

// NewTable is the table cfg describes, index in the configured order, sharing f with the
// others. onSaved, if set, is called with each hand once it is saved.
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

// nextOpen is the next time the tables open after now. Only meaningful with hoursZone set.
func (f *floor) nextOpen(now time.Time) time.Time {
	now = now.In(f.hoursZone)
	open := time.Date(now.Year(), now.Month(), now.Day(), f.openHour, 0, 0, 0, f.hoursZone)
	if !open.After(now) {
		open = open.AddDate(0, 0, 1)
	}
	return open
}

// setNotice stores the notice and publishes it; an empty Kind clears it. Callers hold t.mu.
func (t *Table) setNotice(n TableNoticePayload) {
	t.notice = n
	t.publish(ServerMessage{Type: MsgTableNotice, Payload: n})
}

// waitForOpenHours blocks between hands while the table is closed for the day.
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

// TableUsage is what the frontend's usage widget shows: the floor every table shares.
type TableUsage struct {
	CallsToday   int    `json:"callsToday"`
	DailyCallCap int    `json:"dailyCallCap"`
	Open         bool   `json:"open"`
	OpenHour     int    `json:"openHour"`
	CloseHour    int    `json:"closeHour"`
	Timezone     string `json:"timezone,omitempty"` // IANA zone of the hours; empty when always open
	Spectators   int    `json:"spectators"`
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

func envInt(key string, fallback int) int {
	if v, err := strconv.Atoi(os.Getenv(key)); err == nil {
		return v
	}
	return fallback
}

func envFloat(key string, fallback float64) float64 {
	if v, err := strconv.ParseFloat(os.Getenv(key), 64); err == nil && v > 0 {
		return v
	}
	return fallback
}

// publish sends one table step to every viewer and swaps in the table's snapshot with it.
// The table is converted once: a game_state among msgs gets the snapshot's state as its
// payload. Callers hold t.mu.
func (t *Table) publish(msgs ...ServerMessage) {
	snap := &tableSnap{
		Key:           t.cfg.key(),
		Index:         t.index,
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

// nextHandMs is the whole milliseconds until at, 0 once it has passed or when at is zero.
func nextHandMs(at time.Time) int { return max(int(time.Until(at).Milliseconds()), 0) }

func (f *floor) Pace() float64                       { return math.Float64frombits(f.pace.Load()) }
func (f *floor) setPace(p float64)                   { f.pace.Store(math.Float64bits(p)) }
func (f *floor) paced(d time.Duration) time.Duration { return time.Duration(float64(d) * f.Pace()) }

func (t *Table) sleep(d time.Duration) {
	t.pause(t.paced(d))
}

// waitForBudget reserves the next turn's model calls against the day's cap every table shares
// (see reserve), blocking once the cap is reached, until the next UTC day. playTurn settles it.
func (t *Table) waitForBudget() {
	for {
		day := t.now().UTC().Format("2006-01-02")
		spent := t.reserve(day)
		t.mu.Lock()
		if spent {
			t.budgetDay = day
			if t.notice.Kind == NoticeCap {
				t.setNotice(TableNoticePayload{})
				log.Printf("Daily call cap reset, table %s resumed", t.cfg.key())
			}
			t.mu.Unlock()
			return
		}
		if t.notice.Kind != "cap" {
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

// Run plays the table forever.
func (t *Table) Run() {
	t.startGame()
	for {
		t.playHand()
	}
}

func (t *Table) startGame() {
	t.mu.Lock()
	t.gs = game.NewGame(game.GameConfig{
		PlayerNames:   t.seated,
		StartingStack: t.cfg.startingStack(),
		Stakes:        game.Stakes{SmallBlind: t.cfg.SmallBlind, BigBlind: t.cfg.BigBlind},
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

// lineup asks the LLM service who is seated: LINEUP in production, a rotation over the
// whole roster with the mock provider. The session index it sends is the number of
// sessions already in the local hand log (0 when hands go to Supabase). Every table seats
// the same names, each turned on by its index (rotated).
func lineup(saver handSaver) []string {
	// FIXTURE_LINEUP (test fixtures only; production never sets it): seat these comma-separated names as given, e.g. the
	// roster's longest names, whatever the LLM service would seat. The service is still asked, for the shot clock's budget.
	if v := os.Getenv("FIXTURE_LINEUP"); v != "" {
		var names []string
		for _, n := range strings.Split(v, ",") {
			if n = strings.TrimSpace(n); n != "" {
				names = append(names, n)
			}
		}
		seatedPlayers(func() ([]string, error) { return client.GetSeated(0) }, lineupWait)
		log.Printf("FIXTURE_LINEUP: %v", names)
		return names
	}
	session := 0
	if fs, ok := saver.(*fileSaver); ok {
		// shortcut: parses the whole local log once at startup; fine for dev-sized files.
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
	return seatedPlayers(func() ([]string, error) { return client.GetSeated(session) }, lineupWait)
}

const lineupWait = 5 * time.Second

// rotated is seated turned by n seats, so tables that share a lineup and a seeded deck do not
// deal the same cards to the same models.
func rotated(seated []string, n int) []string {
	n %= len(seated)
	return append(append([]string{}, seated[n:]...), seated[:n]...)
}

// seatedPlayers returns what fetch reports, asking wait apart until it answers with two or
// more names: the lineup and every shot clock's budget come from the LLM service, and while
// it is down no hand could be played anyway.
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
		if i%12 == 0 { // about once a minute
			log.Printf("!!! Lineup unavailable after %d tries (%v); waiting for the LLM service", i, err)
		}
		time.Sleep(wait)
	}
}

// dealHand deals the next hand and publishes hand_start with it; the last hand's turn ends here.
func (t *Table) dealHand() (handStart, error) {
	t.mu.Lock()
	defer t.mu.Unlock()
	t.rebought = append(t.rebought, t.gs.RebuyBrokePlayers(t.cfg.startingStack())...)
	start := startOf(t.gs)
	if err := t.gs.StartHand(); err != nil {
		return start, err
	}
	t.recorder = newHandRecorder(t.gs, t.id, t.cfg.key(), t.rebought)
	t.buttonCards = nil
	t.buttonWinner = nil
	t.turn, t.turnApplied, t.turns = nil, false, 0
	if t.notice.Kind == NoticeOutage {
		t.setNotice(TableNoticePayload{}) // the probe hand plays live; if it fails too, the notice is set again
	}
	log.Printf("%s: started hand #%d", t.cfg.key(), t.gs.HandNumber)
	t.publish(ServerMessage{Type: MsgHandStart, Payload: map[string]interface{}{"handNumber": t.gs.HandNumber}}, ServerMessage{Type: MsgGameState})
	return start, nil
}

func (t *Table) playHand() {
	t.waitForOpenHours()

	start, err := t.dealHand()
	if err != nil {
		log.Printf("Could not start hand: %v", err)
		time.Sleep(5 * time.Second)
		return
	}

	for settled := 0; ; {
		t.mu.Lock()
		dealt := settled < 5 && t.settleStreet()
		complete := t.gs.IsHandComplete()
		done := complete || !t.gs.IsWaitingForAction()
		t.mu.Unlock()
		if dealt && !complete {
			settled++
			t.sleep(postActionDelay) // an all-in run-out deals a street per pause, like any street change
			continue
		}
		if done {
			break
		}
		t.waitForBudget()
		t.playTurn()
	}

	// Outside every lock: the save can wait on the database for as long as it is down.
	if !t.gs.IsHandComplete() {
		log.Printf("Hand #%d stalled on %s with nobody to act; dealing a new hand", t.gs.HandNumber, t.gs.Street)
	} else if t.saveHand() {
		// An outage: wait before the next hand, the probe; dealing it clears the notice.
		wait := t.paced(outagePause)
		t.mu.Lock()
		start.restore(t.gs)
		t.nextHandAt = time.Now().Add(wait) // the countdown and the notice name the same time
		t.notice = TableNoticePayload{
			Kind:      NoticeOutage,
			Message:   "The models can't be reached, so that hand doesn't count.",
			ReopensAt: t.nextHandAt.UTC().Format(time.RFC3339),
		}
		t.publish(ServerMessage{Type: MsgTableNotice, Payload: t.notice}, ServerMessage{Type: MsgGameState})
		t.mu.Unlock()
		time.Sleep(wait) // t.rebought is kept: the restored stacks still hold those rebuys
		return
	}
	t.rebought = nil
	if wait := time.Until(t.nextHandAt); wait > 0 {
		time.Sleep(wait)
	}
}

// outagePause is how long the table waits after a voided hand before dealing the next one.
const outagePause = 5 * time.Minute

// handStart is what a voided hand puts back: every stack, winnings and the button, as they
// were before the blinds, with the hand's cards, pot, moves and winners cleared, so viewers and
// the next deal see the table as if the voided hand never was.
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
	gs.ClearHand() // the street stays complete, so the countdown to the next hand still shows
}

// outage reports whether a hand had no model decision at all because the calls failed: not
// one reply was played, and at least one turn failed at the provider or the LLM service.
// Such a hand measures nothing about the models; a hand of the models' own misses does.
func outage(r history.HandRecord) bool {
	failed := false
	for _, a := range r.Actions {
		switch a.Status {
		case "ok":
			return false
		case "timeout", "api_error", "service_error":
			failed = true
		}
	}
	return failed
}

// saveHand saves the finished hand and returns once it is saved. Hands played by the mock
// provider are only kept locally; they are not real model decisions. A hand that was an
// outage (see outage) is voided instead: not saved, and the caller puts every stack and the
// button back to start. Only the table goroutine changes t.gs and t.recorder, so no lock.
func (t *Table) saveHand() (voided bool) {
	record, prompts := t.recorder.finish(t.gs)
	t.recorder = nil
	if outage(record) {
		log.Printf("Hand #%d voided: no model call succeeded", t.gs.HandNumber)
		return true
	}
	// shortcut: a hand with no decision is not saved; heads-up, a blind posted all-in makes
	// such a hand and its chips go unrecorded. Save it once two-seat tables exist.
	if len(record.Actions) == 0 {
		return false
	}
	if _, toSupabase := t.saver.(*supabaseSaver); toSupabase && record.Config.Provider == "mock" {
		return false
	}

	if record.Config.PromptVersion != t.promptVer {
		version, prompt, err := client.GetSystemPrompt()
		if err != nil {
			log.Printf("Could not fetch system prompt: %v", err)
		} else {
			t.promptVer, t.systemPrompt = version, prompt
		}
	}
	systemPrompt := ""
	if record.Config.PromptVersion == t.promptVer {
		systemPrompt = t.systemPrompt
	}
	t.saveWithRetry(savedHand{Record: record, Prompts: prompts, SystemPrompt: systemPrompt})
	return false
}

// settleStreet deals the next street, and publishes it, when the betting on this one is
// already finished with nobody to act, as in an all-in run-out. Callers hold t.mu.
func (t *Table) settleStreet() bool {
	if t.gs.IsHandComplete() || t.gs.IsWaitingForAction() || !t.gs.NeedToAdvanceStreet() {
		return false
	}
	t.advanceStreet()
	t.publish(ServerMessage{Type: MsgGameState})
	return true
}

// advanceStreet moves to the next street and, when that ends the hand, sets when the next
// one is dealt; the caller publishes the game_state. Callers hold t.mu.
func (t *Table) advanceStreet() {
	if err := t.gs.AdvanceStreet(); err != nil {
		log.Printf("Error advancing street: %v", err)
	}
	if t.gs.IsHandComplete() {
		t.nextHandAt = time.Now().Add(t.paced(postActionDelay + nextHandDelay))
	}
}

var askLLM = client.GetLLMDecision // a test swaps in scripted replies
var renderPrompt = client.RenderPrompt

// playTurn runs one LLM turn on the shared clock: thinking, reasoning, then the action.
func (t *Table) playTurn() {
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
		BudgetMs: int(client.TurnBudget.Milliseconds()), startedAt: time.Now(), Prompt: prompt,
	}}
	t.turn, t.turnApplied = &thinking, false
	t.publish(thinking)
	t.mu.Unlock()

	start := time.Now() // waitForBudget reserved the calls; settle below counts them
	// Reading t.gs without the lock is safe here: only this goroutine changes it.
	turn := decideLLMTurn(t.gs, func() (*client.LLMDecisionResponse, error) { return askLLM(req) })
	decision := turn.decision
	log.Printf("%s: %s: %s %d (%dms)", t.cfg.key(), playerName, decision.Action, decision.Amount, time.Since(start).Milliseconds())
	if remaining := t.paced(thinkingDuration) - time.Since(start); remaining > 0 {
		time.Sleep(remaining)
	}

	if t.budgetDay != "" {
		t.settle(t.budgetDay, decision.Retried)
		t.budgetDay = ""
	}
	t.mu.Lock()
	reason := decision.Reason
	if turn.fallback {
		reason = "" // it argued for the model's own move, not the one played; the saved hand keeps it
	}
	whole := LLMActionPayload{
		Turn:       turnNum,
		PlayerIdx:  playerIdx,
		PlayerName: playerName,
		Action:     turn.applied.Type, // the engine's move, never the model's own wording or number
		Amount:     turn.applied.Amount,
		Reason:     reason,
		Prompt:     cmp.Or(decision.Prompt, prompt),
		Reply:      decision.Raw,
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
	*t.gs = *turn.next // the table the shown move came from; nothing else changed t.gs meanwhile
	t.recorder.endDecision(turn)
	if t.gs.NeedToAdvanceStreet() {
		t.advanceStreet()
	}
	t.turnApplied = true // the action stays the turn, shown as revealed, until the next llm_thinking or hand_start
	t.publish(ServerMessage{Type: MsgGameState})
	t.mu.Unlock()

	t.sleep(postActionDelay)
}

// llmTurn is one model decision and the move the engine will apply for it.
type llmTurn struct {
	decision   *client.LLMDecisionResponse // the service's reply, as the model gave it
	next       *game.GameState             // the table after the move: playTurn makes it the table
	applied    history.AppliedAction       // the move next shows: the stream and the saved hand show this
	serviceErr bool                        // the LLM service could not be reached
	fallback   bool                        // action is not the model's own choice: CHECK when legal, otherwise FOLD
}

// decideLLMTurn asks the LLM service for the current player's move. The service owns the
// prompts, parsing and retries and reports a status; the engine checks the move against
// the rules anyway and falls back (check when legal, else fold) if it cannot be applied.
func decideLLMTurn(gs *game.GameState, ask func() (*client.LLMDecisionResponse, error)) llmTurn {
	idx := gs.CurrentPlayerIdx
	name := gs.Players[idx].Name
	d, err := ask()
	if err != nil {
		log.Printf("❌ LLM ERROR for %s: %v", name, err)
		next := fallbackAction(gs, idx)
		return llmTurn{
			decision:   &client.LLMDecisionResponse{Action: "FOLD", Status: "service_error"},
			next:       next,
			applied:    appliedAction(next, idx),
			serviceErr: true,
			fallback:   true,
		}
	}
	turn := llmTurn{decision: d}
	next, reason := checkLLMDecision(gs, idx, d)
	switch {
	case d.Status != "ok":
		log.Printf("%s: %s (%s), falling back", name, d.Status, d.Error)
	case reason != "":
		// Not expected: the service checked the reply against the legal list the engine sent.
		log.Printf("%s: service returned an unplayable move (%s), falling back", name, reason)
	}
	if d.Status != "ok" || reason != "" {
		next, turn.fallback = fallbackAction(gs, idx), true
	}
	turn.next, turn.applied = next, appliedAction(next, idx)
	return turn
}

// checkLLMDecision plays a reply on a copy of the table, or says why the engine cannot apply it.
func checkLLMDecision(gs *game.GameState, idx int, d *client.LLMDecisionResponse) (*game.GameState, string) {
	actionType, ok := ParseActionType(d.Action)
	if !ok {
		return nil, fmt.Sprintf("%q is not a legal action", d.Action)
	}
	next, err := gs.TryAction(game.Action{Type: actionType, Amount: d.Amount, PlayerIdx: idx})
	if err != nil {
		return nil, err.Error()
	}
	return next, ""
}

// fallbackAction plays CHECK when checking is legal, otherwise FOLD, on a copy of the table.
func fallbackAction(gs *game.GameState, idx int) *game.GameState {
	if next, err := gs.TryAction(game.Action{Type: game.ActionCheck, PlayerIdx: idx}); err == nil {
		return next
	}
	next, _ := gs.TryAction(game.Action{Type: game.ActionFold, PlayerIdx: idx}) // the seat to act can always fold
	return next
}

// buildLLMValidActions converts game valid actions to LLM-friendly format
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
				// The bet covers the stack: the engine plays CALL as an all-in, so offer it.
				llmActions = append(llmActions, game.LLMValidAction{Type: "CALL", Amount: player.Stack})
			}
			llmAction.Amount = va.MaxAmount
		}
		llmActions = append(llmActions, llmAction)
	}

	return llmActions
}
