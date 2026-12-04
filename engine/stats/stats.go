package stats

import (
	"math"
	"slices"
	"sort"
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

const maxCurvePoints = 200

type count struct{ n, d float64 }

func (c *count) add(hit bool) {
	c.d++
	if hit {
		c.n++
	}
}

func (c *count) addN(n, d uint16) {
	c.n += float64(n)
	c.d += float64(d)
}

func (c count) rate() *float64 {
	if c.d == 0 {
		return nil
	}
	r := c.n / c.d
	return &r
}

type chipSum []float64

func (c *chipSum) add(chips []float64, v float64) {
	for len(*c) < len(chips) {
		*c = append(*c, 0)
	}
	for r, x := range chips {
		(*c)[r] += v * x
	}
}

type potMax []int

func (p *potMax) add(bb, v int) {
	for len(*p) <= bb {
		*p = append(*p, 0)
	}
	(*p)[bb] = max((*p)[bb], v)
}

type event struct {
	hand int32
	bb   int32
	raw  float64
}

type profStep struct {
	flags       uint8
	aggr, calls uint16
}

const (
	profOK uint8 = 1 << iota
	profVPIP
	profPFR
)

type acc struct {
	name, model                    string
	bbs, bbCum, aievBBs, aievCum   []float64
	at                             []int32
	prof                           []profStep
	evFrom                         int
	spread                         running
	net                            chipSum
	vpip, pfr, threeBet, cbet, ftc count
	wtsd, wsd, checkFree, miss     count
	aggr, calls                    float64
	potWon, potLost                potMax
	pos                            map[string]*posAcc
	vs                             map[string]*vsAcc
}

type posAcc struct {
	hands     int
	vpip, pfr count
	bb        float64
}

type vsAcc struct {
	pots   int
	net    chipSum
	hands  int
	events []event
}

type tableAcc struct {
	hands  int
	net    chipSum
	bbSum  float64
	events []event
	vs     map[string]*vsAcc
}

type tableAccs struct {
	hands  int
	blinds map[int]int
	ref    int
	models map[string]*tableAcc
}

func (t *tableAccs) get(name string) *tableAcc {
	if t.models[name] == nil {
		t.models[name] = &tableAcc{vs: map[string]*vsAcc{}}
	}
	return t.models[name]
}

func vsOf(m map[string]*vsAcc, name string) *vsAcc {
	if m[name] == nil {
		m[name] = &vsAcc{}
	}
	return m[name]
}

type lineupRow struct {
	hand  int
	ids   []int
	table int
}

type Builder struct {
	n       int
	accs    map[string]*acc
	ids     map[string]int
	names   []string
	tables  map[string]*tableAccs
	tids    map[string]int
	tkeys   []string
	bbs     []int
	bbIDs   map[int]int
	blinds  map[int]int
	ref     int
	pending map[int]bool
	evDirty map[*acc]bool
	lineups []lineupRow
	lineup  map[int][]int
	byHand  []int32
}

func NewBuilder(blinds ...int) *Builder {
	b := &Builder{accs: map[string]*acc{}, ids: map[string]int{}, tables: map[string]*tableAccs{}, tids: map[string]int{}, bbIDs: map[int]int{}, blinds: map[int]int{}, pending: map[int]bool{}, evDirty: map[*acc]bool{}, lineup: map[int][]int{}}
	for _, bb := range blinds {
		b.bbID(max(bb, 1))
	}
	return b
}

func Blinds(hands []Hand) []int {
	seen := map[int]bool{}
	var out []int
	for _, h := range hands {
		if bb := max(h.BigBlind, 1); !seen[bb] {
			seen[bb] = true
			out = append(out, bb)
		}
	}
	return out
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

func (b *Builder) get(name string) *acc {
	if b.accs[name] == nil {
		b.accs[name] = &acc{name: name, pos: map[string]*posAcc{}, vs: map[string]*vsAcc{}, evFrom: -1}
		b.ids[name] = len(b.names)
		b.names = append(b.names, name)
	}
	return b.accs[name]
}

func (b *Builder) bbID(bb int) int {
	id, ok := b.bbIDs[bb]
	if !ok {
		id = len(b.bbs)
		b.bbIDs[bb] = id
		b.bbs = append(b.bbs, bb)
	}
	return id
}

func (b *Builder) chipsAt(bb int) []float64 {
	out := make([]float64, len(b.bbs))
	for r, ref := range b.bbs {
		out[r] = float64(ref) / float64(bb)
	}
	return out
}

func countBlind(blinds map[int]int, ref, bb int) int {
	blinds[bb]++
	if blinds[bb] > blinds[ref] || blinds[bb] == blinds[ref] && bb > ref {
		return bb
	}
	return ref
}

func (b *Builder) chips(c chipSum, ref int) float64 {
	if r, ok := b.bbIDs[ref]; ok && r < len(c) {
		return c[r]
	}
	return 0
}

func (b *Builder) chipsInt(c chipSum, ref int) int { return int(math.Round(b.chips(c, ref))) }

func (b *Builder) biggest(p potMax, ref int) int {
	out := 0
	for id, v := range p {
		out = max(out, int(math.Round(float64(v)*(float64(ref)/float64(b.bbs[id])))))
	}
	return out
}

func (b *Builder) HasBlind(bb int) bool {
	_, ok := b.bbIDs[max(bb, 1)]
	return ok
}

func (b *Builder) Add(h Hand) {
	i := b.n
	b.n++
	hand := i + 1
	bb := max(h.BigBlind, 1)
	bid := b.bbID(bb)
	b.ref = countBlind(b.blinds, b.ref, bb)
	fbb := float64(bb)
	chips := b.chipsAt(bb)

	var at *tableAccs
	tid := -1
	if h.TableKey != "" {
		if b.tables[h.TableKey] == nil {
			b.tables[h.TableKey] = &tableAccs{models: map[string]*tableAcc{}, blinds: map[int]int{}}
			b.tids[h.TableKey] = len(b.tkeys)
			b.tkeys = append(b.tkeys, h.TableKey)
		}
		at = b.tables[h.TableKey]
		at.hands++
		at.ref = countBlind(at.blinds, at.ref, bb)
		tid = b.tids[h.TableKey]
	}
	ev, done := h.aievNet()
	if !done {
		b.pending[i] = true
	}

	accs := make([]*acc, len(h.seats))
	names := make([]string, len(h.seats))
	for j, s := range h.seats {
		names[j] = s.name.String()
		accs[j] = b.get(names[j])
		if s.model != 0 {
			accs[j].model = s.model.String()
		}
	}
	for j, s := range h.seats {
		a := accs[j]
		a.miss.addN(s.missed, s.decisions)
		a.checkFree.addN(s.freeFolds, s.freeChecks)
		a.aggr += float64(s.aggr)
		a.calls += float64(s.calls)
	}

	for j, s := range h.seats {
		a := accs[j]
		net := s.net
		x := float64(net) / fbb
		a.net.add(chips, float64(net))
		a.bbs = append(a.bbs, x)
		a.spread.add(x)
		a.bbCum = append(a.bbCum, last(a.bbCum)+x)
		a.at = append(a.at, int32(i))
		y := ev[j] / fbb
		a.aievBBs = append(a.aievBBs, y)
		a.aievCum = append(a.aievCum, last(a.aievCum)+y)
		var ta *tableAcc
		if at != nil {
			ta = at.get(names[j])
			ta.hands++
			ta.net.add(chips, float64(net))
			ta.bbSum += x
			if net != 0 {
				ta.events = append(ta.events, event{int32(hand), int32(bid), float64(net)})
			}
		}

		position := s.position.String()
		p := a.pos[position]
		if p == nil {
			p = &posAcc{}
			a.pos[position] = p
		}
		p.hands++
		p.bb += x
		step := profStep{aggr: s.aggr, calls: s.calls}
		if s.has(factOKPre) {
			a.vpip.add(s.has(factVPIP))
			a.pfr.add(s.has(factPFR))
			p.vpip.add(s.has(factVPIP))
			p.pfr.add(s.has(factPFR))
			step.flags |= profOK
			if s.has(factVPIP) {
				step.flags |= profVPIP
			}
			if s.has(factPFR) {
				step.flags |= profPFR
			}
		}
		a.prof = append(a.prof, step)
		if s.has(factThreeOpp) {
			a.threeBet.add(s.has(factThree))
		}
		if s.has(factCBetOpp) {
			a.cbet.add(s.has(factCBet))
		}
		if s.has(factFTCOpp) {
			a.ftc.add(s.has(factFTC))
		}
		if h.flop && !s.has(factFoldedPre) {
			a.wtsd.add(s.has(factShowdown))
		}
		if s.has(factShowdown) {
			a.wsd.add(s.has(factWonPot))
		}
		if net > 0 {
			a.potWon.add(bid, h.totalPot)
		} else if net < 0 && s.has(factInPot) {
			a.potLost.add(bid, h.totalPot)
		}

		for k, other := range h.seats {
			if k == j {
				continue
			}
			v := vsOf(a.vs, names[k])
			var tv *vsAcc
			if ta != nil {
				tv = vsOf(ta.vs, names[k])
				tv.hands++
			}
			keep := names[j] < names[k]
			v.hands++
			if !s.has(factInPot) || !other.has(factInPot) {
				continue
			}
			v.pots++
			on, d := other.net, 0.0
			if net > 0 && on < 0 {
				d = float64(-on) * float64(net) / h.totalWon
			} else if net < 0 && on > 0 {
				d = -float64(-net) * float64(on) / h.totalWon
			}
			v.net.add(chips, d)
			if d != 0 && keep {
				v.events = append(v.events, event{int32(hand), int32(bid), d})
			}
			if tv != nil {
				tv.pots++
				tv.net.add(chips, d)
				if d != 0 && keep {
					tv.events = append(tv.events, event{int32(hand), int32(bid), d})
				}
			}
		}
	}

	seated := make([]int, 0, len(h.seats))
	for _, name := range names {
		seated = append(seated, b.ids[name])
	}
	sort.Ints(seated)
	b.byHand = append(b.byHand, int32(tid))
	if was, ok := b.lineup[tid]; !ok || !slices.Equal(seated, was) {
		b.lineup[tid] = seated
		b.lineups = append(b.lineups, lineupRow{hand, seated, tid})
	}
}

func last(xs []float64) float64 {
	if len(xs) == 0 {
		return 0
	}
	return xs[len(xs)-1]
}

func (b *Builder) SetEV(i int, h Hand) {
	if i < 0 || i >= b.n {
		return
	}
	ev, done := h.aievNet()
	if !done {
		return
	}
	delete(b.pending, i)
	fbb := float64(max(h.BigBlind, 1))
	for j, s := range h.seats {
		a := b.accs[s.name.String()]
		if a == nil {
			continue
		}
		k, ok := slices.BinarySearch(a.at, int32(i))
		if !ok {
			continue
		}
		y := ev[j] / fbb
		if a.aievBBs[k] == y {
			continue
		}
		a.aievBBs[k] = y
		if a.evFrom < 0 || k < a.evFrom {
			a.evFrom = k
		}
		b.evDirty[a] = true
	}
}

func (b *Builder) settle() {
	for a := range b.evDirty {
		total := 0.0
		if a.evFrom > 0 {
			total = a.aievCum[a.evFrom-1]
		}
		for k := a.evFrom; k < len(a.aievBBs); k++ {
			total += a.aievBBs[k]
			a.aievCum[k] = total
		}
		a.evFrom = -1
	}
	clear(b.evDirty)
}

func (b *Builder) Stats() Stats {
	b.settle()
	out := Stats{Models: []Model{}, Partial: len(b.pending) > 0}
	if b.n > 0 {
		out.Scope = Scope{BigBlind: b.ref}
	}
	out.Tables = b.tableResults()
	out.Scope.Hands = b.n
	for _, a := range b.accs {
		out.Models = append(out.Models, b.result(a))
	}
	sort.Slice(out.Models, func(i, j int) bool {
		if out.Models[i].NetChips != out.Models[j].NetChips {
			return out.Models[i].NetChips > out.Models[j].NetChips
		}
		return out.Models[i].Name < out.Models[j].Name
	})
	return out
}

func (b *Builder) TablePnL(key string) (hands int, models []TableModel) {
	t := b.tables[key]
	if t == nil {
		return 0, []TableModel{}
	}
	models = make([]TableModel, 0, len(t.models))
	for name, a := range t.models {
		m := TableModel{Name: name, Hands: a.hands, NetChips: b.chipsInt(a.net, t.ref)}
		if a.hands > 0 {
			m.BB100 = 100 * (a.bbSum / float64(a.hands))
		}
		models = append(models, m)
	}
	sort.Slice(models, func(i, j int) bool {
		if models[i].NetChips != models[j].NetChips {
			return models[i].NetChips > models[j].NetChips
		}
		return models[i].Name < models[j].Name
	})
	return t.hands, models
}

func aggressive(a history.ActionRecord) bool {
	switch a.Applied.Type {
	case "BET", "RAISE":
		return true
	case "ALL_IN":
		return a.StackBefore > a.ToCall
	}
	return false
}

func statusOK(a history.ActionRecord) bool { return a.Status == history.StatusOK }

func missed(a history.ActionRecord) bool {
	return a.Status == history.StatusIllegal || a.Status == history.StatusUnparseable
}

func putsChipsIn(a history.ActionRecord) bool {
	switch a.Applied.Type {
	case "CALL", "BET", "RAISE", "ALL_IN":
		return true
	}
	return false
}

func checkLegal(a history.ActionRecord) bool {
	for _, l := range a.LegalActions {
		if l.Type == "CHECK" {
			return true
		}
	}
	return false
}

func (b *Builder) tableResults() []Table {
	var out []Table
	for key, t := range b.tables {
		row := Table{Key: key, Hands: t.hands, Models: []TableModel{}}
		for name, a := range t.models {
			m := TableModel{Name: name, Hands: a.hands, NetChips: b.chipsInt(a.net, b.ref), Vs: map[string]Vs{}}
			if a.hands > 0 {
				m.BB100 = 100 * a.bbSum / float64(a.hands)
			}
			for o, v := range a.vs {
				m.Vs[o] = Vs{Pots: v.pots, NetChips: b.chipsInt(v.net, b.ref), Hands: v.hands}
			}
			row.Models = append(row.Models, m)
		}
		sort.Slice(row.Models, func(i, j int) bool {
			if row.Models[i].NetChips != row.Models[j].NetChips {
				return row.Models[i].NetChips > row.Models[j].NetChips
			}
			return row.Models[i].Name < row.Models[j].Name
		})
		out = append(out, row)
	}
	sort.Slice(out, func(i, j int) bool { return out[i].Key < out[j].Key })
	return out
}

func (b *Builder) result(a *acc) Model {
	n := len(a.bbs)
	m := Model{
		Name: a.name, Model: a.model, Hands: n,
		NetChips: b.chipsInt(a.net, b.ref), BB100: a.bb100(), BB100CI: a.spread.ci95(cumMean(a.bbCum)), AIEVBB100: 100 * cumMean(a.aievCum),
		VPIP: a.vpip.rate(), PFR: a.pfr.rate(), AF: a.af(), ThreeBet: a.threeBet.rate(),
		CBet: a.cbet.rate(), FoldToCBet: a.ftc.rate(), WTSD: a.wtsd.rate(), WSD: a.wsd.rate(),
		FoldCheckFree: a.checkFree.rate(), MissRate: a.miss.rate(),
		BiggestPotWon: b.biggest(a.potWon, b.ref), BiggestPotLost: b.biggest(a.potLost, b.ref),
		ByPosition: map[string]Position{}, CumulativeBB: curveOf(a.bbCum), CumulativeAIEVBB: curveOf(a.aievCum), Vs: map[string]Vs{},
	}
	for name, p := range a.pos {
		m.ByPosition[name] = Position{Hands: p.hands, VPIP: p.vpip.rate(), PFR: p.pfr.rate(), BB100: 100 * p.bb / float64(p.hands)}
	}
	for name, v := range a.vs {
		m.Vs[name] = Vs{Pots: v.pots, NetChips: b.chipsInt(v.net, b.ref), Hands: v.hands}
	}
	return m
}

func cumMean(cum []float64) float64 {
	if len(cum) == 0 {
		return 0
	}
	return cum[len(cum)-1] / float64(len(cum))
}

func (a *acc) bb100() float64 {
	if len(a.bbs) == 0 {
		return 0
	}
	return 100 * (a.bbCum[len(a.bbCum)-1] / float64(len(a.bbs)))
}

func (a *acc) af() *float64 {
	if a.calls == 0 {
		return nil
	}
	af := a.aggr / a.calls
	return &af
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
	return &[2]float64{100 * (m - half), 100 * (m + half)}
}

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
	for i := step - 1; i < n; i += step {
		out = append(out, [2]float64{float64(i + 1), cum[i]})
	}
	if n%step != 0 {
		out = append(out, [2]float64{float64(n), cum[n-1]})
	}
	return out
}
