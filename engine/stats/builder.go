package stats

import (
	"math"
	"slices"
	"sort"
)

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
