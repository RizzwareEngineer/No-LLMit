package stats

import (
	"cmp"
	"math"
	"slices"
	"strings"
	"time"

	"github.com/rizzwareengineer/no-LLMit/engine/history"
)

type Stats struct {
	GeneratedAt time.Time `json:"generated_at"`
	Scope       Scope     `json:"scope"`
	Models      []Model   `json:"models"`
	Seated      []string  `json:"seated,omitempty"`
	Tables      []Table   `json:"tables,omitempty"`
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
	b := NewBuilder()
	for _, h := range hands {
		b.Add(h)
	}
	return b.Stats(), b.Timeline()
}

type count struct{ n, d float64 }

func (c *count) add(n, d uint16) {
	c.n += float64(n)
	c.d += float64(d)
}

func (c *count) addFact(f, chance, taken facts) {
	if !f.has(chance) {
		return
	}
	c.d++
	if f.has(taken) {
		c.n++
	}
}

func (c count) rate() *float64 {
	if c.d == 0 {
		return nil
	}
	r := round(c.n/c.d, ratePlaces)
	return &r
}

type preflopCounts struct{ vpip, pfr count }

func (p *preflopCounts) add(f facts) {
	p.vpip.addFact(f, factOKPre, factVPIP)
	p.pfr.addFact(f, factOKPre, factPFR)
}

type event struct {
	hand int32
	bbs  float64
}

type acc struct {
	id                  int
	name, model         string
	bbCum, aievCum      []float64
	at                  []int32
	plays               []play
	spread              running
	preflop             preflopCounts
	threeBet, cbet, ftc count
	wtsd, wsd, af       count
	checkFree, miss     count
	potWon, potLost     float64
	pos                 map[string]*posAcc
	vs                  rivals
}

func (a *acc) addResult(hand int, won, aiev float64) {
	a.at = append(a.at, int32(hand-1))
	a.spread.add(won)
	a.bbCum = append(a.bbCum, last(a.bbCum)+won)
	a.aievCum = append(a.aievCum, last(a.aievCum)+aiev)
}

func (a *acc) addPlay(s *seatFacts) {
	a.plays = append(a.plays, s.play)
	a.preflop.add(s.facts)
	a.af.add(s.aggr, s.calls)
	a.miss.add(s.missed, s.decisions)
	a.checkFree.add(s.freeFolds, s.freeChecks)
	a.threeBet.addFact(s.facts, factThreeOpp, factThree)
	a.cbet.addFact(s.facts, factCBetOpp, factCBet)
	a.ftc.addFact(s.facts, factFTCOpp, factFTC)
	a.wtsd.addFact(s.facts, factSawFlop, factShowdown)
	a.wsd.addFact(s.facts, factShowdown, factWonPot)
}

func (a *acc) addPot(s *seatFacts, pot float64) {
	if s.net > 0 {
		a.potWon = max(a.potWon, pot)
	} else if s.net < 0 && s.has(factInPot) {
		a.potLost = max(a.potLost, pot)
	}
}

type posAcc struct {
	hands   int
	bbs     float64
	preflop preflopCounts
}

func (p *posAcc) add(s *seatFacts, won float64) {
	p.hands++
	p.bbs += won
	p.preflop.add(s.facts)
}

type vsAcc struct {
	pots   int
	bbs    float64
	hands  int
	events []event
}

type rivals map[string]*vsAcc

func (r rivals) add(hand int, h *Hand, seat int) {
	s := &h.seats[seat]
	name := s.name.Value()
	for k := range h.seats {
		if k == seat {
			continue
		}
		o := &h.seats[k]
		other := o.name.Value()
		v := entry(r, other)
		v.hands++
		if !s.has(factInPot) || !o.has(factInPot) {
			continue
		}
		v.pots++
		won := h.wonFrom(s, o)
		v.bbs += won
		if won != 0 && name < other {
			v.events = append(v.events, event{int32(hand), won})
		}
	}
}

type tableAcc struct {
	hands  int
	bbs    float64
	events []event
	vs     rivals
}

func (t *tableAcc) addResult(hand int, won float64) {
	t.hands++
	t.bbs += won
	if won != 0 {
		t.events = append(t.events, event{int32(hand), won})
	}
}

type tableAccs struct {
	id     int
	hands  int
	models map[string]*tableAcc
}

func (t *tableAccs) add(hand int, h *Hand) {
	t.hands++
	for j := range h.seats {
		s := &h.seats[j]
		name := s.name.Value()
		if t.models[name] == nil {
			t.models[name] = &tableAcc{vs: rivals{}}
		}
		a := t.models[name]
		a.addResult(hand, h.inBlinds(float64(s.net)))
		a.vs.add(hand, h, j)
	}
}

func entry[V any](m map[string]*V, key string) *V {
	if m[key] == nil {
		m[key] = new(V)
	}
	return m[key]
}

type lineupRow struct {
	hand  int
	ids   []int
	table int
}

const noTable = -1

type Builder struct {
	n       int
	accs    map[string]*acc
	names   []string
	tables  map[string]*tableAccs
	tkeys   []string
	blinds  map[int]int
	ref     int
	lineups []lineupRow
	lineup  map[int][]int
	byHand  []int32
}

func NewBuilder() *Builder {
	return &Builder{accs: map[string]*acc{}, tables: map[string]*tableAccs{}, blinds: map[int]int{}, lineup: map[int][]int{}}
}

func (b *Builder) Add(h Hand) {
	b.n++
	b.addBlind(h.blind())
	ids := make([]int, len(h.seats))
	for j := range h.seats {
		s := &h.seats[j]
		won := h.inBlinds(float64(s.net))
		a := b.model(s)
		a.addResult(b.n, won, h.inBlinds(s.ev))
		a.addPlay(s)
		a.addPot(s, h.inBlinds(float64(h.totalPot)))
		entry(a.pos, s.position.Value()).add(s, won)
		a.vs.add(b.n, &h, j)
		ids[j] = a.id
	}
	tid := noTable
	if key := h.TableKey.Value(); key != "" {
		t := b.table(key)
		t.add(b.n, &h)
		tid = t.id
	}
	b.addLineup(tid, ids)
}

func (b *Builder) addBlind(bb int) {
	b.blinds[bb]++
	if n, most := b.blinds[bb], b.blinds[b.ref]; n > most || n == most && bb > b.ref {
		b.ref = bb
	}
}

func (b *Builder) model(s *seatFacts) *acc {
	name := s.name.Value()
	a := b.accs[name]
	if a == nil {
		a = &acc{id: len(b.names), name: name, pos: map[string]*posAcc{}, vs: rivals{}}
		b.accs[name] = a
		b.names = append(b.names, name)
	}
	if model := s.model.Value(); model != "" {
		a.model = model
	}
	return a
}

func (b *Builder) table(key string) *tableAccs {
	t := b.tables[key]
	if t == nil {
		t = &tableAccs{id: len(b.tkeys), models: map[string]*tableAcc{}}
		b.tables[key] = t
		b.tkeys = append(b.tkeys, key)
	}
	return t
}

func (b *Builder) addLineup(table int, seated []int) {
	slices.Sort(seated)
	b.byHand = append(b.byHand, int32(table))
	if was, ok := b.lineup[table]; !ok || !slices.Equal(seated, was) {
		b.lineup[table] = seated
		b.lineups = append(b.lineups, lineupRow{b.n, seated, table})
	}
}

func last(xs []float64) float64 {
	if len(xs) == 0 {
		return 0
	}
	return xs[len(xs)-1]
}

type running struct {
	n, mean, m2 float64
}

func (r *running) add(x float64) {
	r.n++
	d := x - r.mean
	r.mean += d / r.n
	r.m2 += float64(d * (x - r.mean))
}

func (r running) ci95(m float64) *[2]float64 {
	if r.n < 2 {
		return nil
	}
	half := 1.96 * math.Sqrt(r.m2/(r.n-1)) / math.Sqrt(r.n)
	return &[2]float64{per100(m - half), per100(m + half)}
}

const maxCurvePoints = 200

const (
	exactPlaces = 9
	ratePlaces  = 4
	curvePlaces = 2
)

func round(x float64, places int) float64 {
	p := math.Pow10(places)
	return math.Round(x*p)/p + 0
}

func per100(perHand float64) float64 { return round(100*perHand, exactPlaces) }

func (b *Builder) chips(bbs float64) int { return int(math.Round(bbs * float64(b.ref))) }

func (b *Builder) Stats() Stats {
	out := Stats{Scope: Scope{BigBlind: b.ref, Hands: b.n}, Models: make([]Model, 0, len(b.accs)), Tables: b.tableResults()}
	for _, a := range b.accs {
		out.Models = append(out.Models, b.result(a))
	}
	slices.SortFunc(out.Models, func(x, y Model) int { return mostChipsFirst(x.NetChips, y.NetChips, x.Name, y.Name) })
	return out
}

func mostChipsFirst(netX, netY int, nameX, nameY string) int {
	return cmp.Or(cmp.Compare(netY, netX), strings.Compare(nameX, nameY))
}

func (b *Builder) tableResults() []Table {
	var out []Table
	for key, t := range b.tables {
		out = append(out, Table{Key: key, Hands: t.hands, Models: b.tableModels(t)})
	}
	slices.SortFunc(out, func(x, y Table) int { return strings.Compare(x.Key, y.Key) })
	return out
}

func (b *Builder) tableModels(t *tableAccs) []TableModel {
	out := make([]TableModel, 0, len(t.models))
	for name, a := range t.models {
		out = append(out, TableModel{Name: name, Hands: a.hands, NetChips: b.chips(a.bbs), BB100: round(100*a.bbs/float64(a.hands), exactPlaces), Vs: b.vsResults(a.vs)})
	}
	slices.SortFunc(out, func(x, y TableModel) int { return mostChipsFirst(x.NetChips, y.NetChips, x.Name, y.Name) })
	return out
}

func (b *Builder) vsResults(r rivals) map[string]Vs {
	out := make(map[string]Vs, len(r))
	for name, v := range r {
		out[name] = Vs{Pots: v.pots, NetChips: b.chips(v.bbs), Hands: v.hands}
	}
	return out
}

func (b *Builder) result(a *acc) Model {
	mean := cumMean(a.bbCum)
	m := Model{
		Name: a.name, Model: a.model, Hands: len(a.bbCum),
		NetChips: b.chips(last(a.bbCum)), BB100: per100(mean), BB100CI: a.spread.ci95(mean), AIEVBB100: per100(cumMean(a.aievCum)),
		VPIP: a.preflop.vpip.rate(), PFR: a.preflop.pfr.rate(), AF: a.af.rate(), ThreeBet: a.threeBet.rate(),
		CBet: a.cbet.rate(), FoldToCBet: a.ftc.rate(), WTSD: a.wtsd.rate(), WSD: a.wsd.rate(),
		FoldCheckFree: a.checkFree.rate(), MissRate: a.miss.rate(),
		BiggestPotWon: b.chips(a.potWon), BiggestPotLost: b.chips(a.potLost),
		ByPosition: map[string]Position{}, CumulativeBB: curveOf(a.bbCum), CumulativeAIEVBB: curveOf(a.aievCum), Vs: b.vsResults(a.vs),
	}
	for name, p := range a.pos {
		m.ByPosition[name] = Position{Hands: p.hands, VPIP: p.preflop.vpip.rate(), PFR: p.preflop.pfr.rate(), BB100: round(100*p.bbs/float64(p.hands), exactPlaces)}
	}
	return m
}

func cumMean(cum []float64) float64 { return last(cum) / float64(len(cum)) }

func curveStep(n int) int {
	if n+1 > maxCurvePoints {
		return (n + maxCurvePoints - 3) / (maxCurvePoints - 2)
	}
	return 1
}

func curveOf(cum []float64) [][2]float64 {
	n := len(cum)
	step := curveStep(n)
	out := make([][2]float64, 1, n/step+2)
	for i := step - 1; i < n-1; i += step {
		out = append(out, [2]float64{float64(i + 1), round(cum[i], curvePlaces)})
	}
	return append(out, [2]float64{float64(n), round(cum[n-1], exactPlaces)})
}
