package stats

import (
	"math"
	"sort"
	"time"

	"github.com/rizzwareengineer/no-LLMit/engine/history"
)

type Stats struct {
	GeneratedAt time.Time `json:"generated_at"`
	Scope       Scope     `json:"scope"`
	Models      []Model   `json:"models"`
	Seated      []string  `json:"seated,omitempty"`
	Partial     bool      `json:"partial"`
}

type Scope struct {
	TableID       string `json:"table_id"`
	PromptVersion string `json:"prompt_version"`
	BigBlind      int    `json:"big_blind"`
	Hands         int    `json:"hands"`
	Sessions      int    `json:"sessions"`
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
	AvgBetPctPot     *float64            `json:"-"`
	FoldCheckFree    *float64            `json:"fold_when_check_free"`
	ErrorRate        *float64            `json:"-"`
	RetryRate        *float64            `json:"-"`
	MissRate         *float64            `json:"miss_rate"`
	AvgLatencyMs     int                 `json:"-"`
	CostUSD          float64             `json:"-"`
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

func SessionID(h history.HandRecord) string { return h.TableID }

const maxCurvePoints = 200

type count struct{ n, d float64 }

func (c *count) add(hit bool) {
	c.d++
	if hit {
		c.n++
	}
}

func (c count) rate() *float64 {
	if c.d == 0 {
		return nil
	}
	r := c.n / c.d
	return &r
}

type acc struct {
	name, model                       string
	bbs, aievBBs                      []float64
	bbSum                             float64
	net                               float64
	vpip, pfr, threeBet, cbet, ftc    count
	wtsd, wsd, checkFree, errs, retry count
	miss                              count
	aggr, calls                       float64
	betPct                            count
	latency                           float64
	cost                              float64
	potWon, potLost                   int
	pos                               map[string]*posAcc
	vs                                map[string]*vsAcc
}

type posAcc struct {
	hands     int
	vpip, pfr count
	bb        float64
}

type vsAcc struct {
	pots  int
	net   float64
	hands int
}

func Compute(hands []history.HandRecord) Stats {
	s, _ := compute(hands, nil)
	return s
}

func ComputeWithTimeline(hands []history.HandRecord) (Stats, Timeline) {
	tl := newTimelineBuilder(hands)
	return compute(hands, tl)
}

func compute(hands []history.HandRecord, tl *timelineBuilder) (Stats, Timeline) {
	out := Stats{Models: []Model{}}
	accs := map[string]*acc{}
	get := func(name string) *acc {
		if accs[name] == nil {
			accs[name] = &acc{name: name, pos: map[string]*posAcc{}, vs: map[string]*vsAcc{}}
		}
		return accs[name]
	}

	sessions := map[string]bool{}
	ref := scopeBigBlind(hands)
	for hi, h := range hands {
		sessions[SessionID(h)] = true
		out.Scope = Scope{TableID: h.TableID, PromptVersion: h.Config.PromptVersion, BigBlind: ref}
		if !addHand(h, get, ref) {
			out.Partial = true
		}
		if tl != nil {
			tl.after(hi, h, accs)
		}
	}
	out.Scope.Hands = len(hands)
	out.Scope.Sessions = len(sessions)

	for _, a := range accs {
		out.Models = append(out.Models, a.result())
	}
	sort.Slice(out.Models, func(i, j int) bool {
		if out.Models[i].NetChips != out.Models[j].NetChips {
			return out.Models[i].NetChips > out.Models[j].NetChips
		}
		return out.Models[i].Name < out.Models[j].Name
	})
	if tl == nil {
		return out, Timeline{}
	}
	return out, tl.result()
}

func bigBlind(h history.HandRecord) int { return max(h.Config.BigBlind, 1) }

func scopeBigBlind(hands []history.HandRecord) int {
	n := map[int]int{}
	ref := 0
	for _, h := range hands {
		bb := bigBlind(h)
		n[bb]++
		if n[bb] > n[ref] || n[bb] == n[ref] && bb > ref {
			ref = bb
		}
	}
	return ref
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

type seatHand struct {
	name             string
	a                *acc
	okPre, vpip, pfr bool
	threeOpp, three  bool
	cbetOpp, cbet    bool
	ftcOpp, ftc      bool
	foldedPre, inPot bool
	showdown, wonPot bool
}

func addHand(h history.HandRecord, get func(string) *acc, ref int) bool {
	bb := float64(bigBlind(h))
	chips := float64(ref) / bb
	sh := make(map[int]*seatHand, len(h.Seats))
	for _, s := range h.Seats {
		a := get(s.Name)
		sh[s.Seat] = &seatHand{name: s.Name, a: a}
		if s.Model != "" {
			a.model = s.Model
		}
	}

	raises, pfa := 0, -1
	flopBet, cbetMade, raisedAfterCbet, pfaActed := false, false, false, false
	ftcSeen := map[int]bool{}
	for _, act := range h.Actions {
		s := sh[act.Seat]
		if s == nil {
			continue
		}
		a := s.a
		ok := act.Status == "ok"
		aggr := aggressive(act)

		a.errs.add(!ok)
		a.retry.add(act.Retried)
		a.miss.add(act.Status == "illegal" || act.Status == "unparseable")
		a.latency += float64(act.LatencyMs)
		if act.CostUSD != nil {
			a.cost += *act.CostUSD
		}
		if putsChipsIn(act) {
			s.inPot = true
		}
		if ok && checkLegal(act) {
			a.checkFree.add(act.Applied.Type == "FOLD")
		}

		switch act.Street {
		case "preflop":
			if act.Applied.Type == "FOLD" {
				s.foldedPre = true
			}
			if ok {
				s.okPre = true
				s.vpip = s.vpip || putsChipsIn(act)
				s.pfr = s.pfr || aggr
				if raises == 1 && !s.threeOpp {
					s.threeOpp, s.three = true, aggr
				}
			}
			if aggr {
				raises++
				pfa = act.Seat
			}
		case "flop":
			if act.Seat == pfa && !pfaActed && !flopBet {
				pfaActed = true
				if ok {
					s.cbetOpp, s.cbet = true, aggr
				}
				cbetMade = aggr
			} else if cbetMade && !raisedAfterCbet && act.Seat != pfa && act.ToCall > 0 && !ftcSeen[act.Seat] {
				ftcSeen[act.Seat] = true
				if ok {
					s.ftcOpp, s.ftc = true, act.Applied.Type == "FOLD"
				}
			}
			if act.Seat == pfa {
				pfaActed = true
			}
			if aggr {
				raisedAfterCbet = cbetMade && flopBet
				flopBet = true
			}
		}

		if act.Street != "preflop" && ok {
			if aggr {
				a.aggr++
				if act.ToCall == 0 && act.PotBefore > 0 {
					a.betPct.n += float64(act.Applied.Amount) / float64(act.PotBefore)
					a.betPct.d++
				}
			} else if putsChipsIn(act) {
				a.calls++
			}
		}
	}

	for _, sd := range h.Result.Showdown {
		if s := sh[sd.Seat]; s != nil {
			s.showdown, s.inPot = true, true
		}
	}
	var put []int
	contrib := contributions(h)
	for _, c := range contrib {
		put = append(put, c)
	}
	sort.Sort(sort.Reverse(sort.IntSlice(put)))
	totalPot, totalWon := 0, 0.0
	for i, c := range put {
		totalPot += c
		if i == 0 && len(put) > 1 {
			totalPot -= c - put[1]
		}
	}
	for _, p := range h.Result.Pots {
		if s := sh[p.WinnerSeat]; s != nil {
			s.wonPot = true
		}
	}
	for _, n := range h.Result.Net {
		if n > 0 {
			totalWon += float64(n)
		}
	}

	aiev, evDone := aievNet(h)
	for _, seat := range h.Seats {
		s, a := sh[seat.Seat], sh[seat.Seat].a
		net := netOf(&h, seat.Seat)
		a.net += float64(net) * chips
		a.bbs = append(a.bbs, float64(net)/bb)
		a.bbSum += float64(net) / bb
		a.aievBBs = append(a.aievBBs, aiev[seat.Seat]/bb)

		p := a.pos[seat.Position]
		if p == nil {
			p = &posAcc{}
			a.pos[seat.Position] = p
		}
		p.hands++
		p.bb += float64(net) / bb
		if s.okPre {
			a.vpip.add(s.vpip)
			a.pfr.add(s.pfr)
			p.vpip.add(s.vpip)
			p.pfr.add(s.pfr)
		}
		if s.threeOpp {
			a.threeBet.add(s.three)
		}
		if s.cbetOpp {
			a.cbet.add(s.cbet)
		}
		if s.ftcOpp {
			a.ftc.add(s.ftc)
		}
		if len(h.Board) >= 3 && !s.foldedPre {
			a.wtsd.add(s.showdown)
		}
		if s.showdown {
			a.wsd.add(s.wonPot)
		}
		if net > 0 {
			a.potWon = max(a.potWon, int(math.Round(float64(totalPot)*chips)))
		} else if net < 0 && s.inPot {
			a.potLost = max(a.potLost, int(math.Round(float64(totalPot)*chips)))
		}

		for _, other := range h.Seats {
			if other.Seat == seat.Seat {
				continue
			}
			v := a.vs[other.Name]
			if v == nil {
				v = &vsAcc{}
				a.vs[other.Name] = v
			}
			v.hands++
			if !s.inPot || !sh[other.Seat].inPot {
				continue
			}
			v.pots++
			on := netOf(&h, other.Seat)
			if net > 0 && on < 0 {
				v.net += float64(-on) * float64(net) / totalWon * chips
			} else if net < 0 && on > 0 {
				v.net -= float64(-net) * float64(on) / totalWon * chips
			}
		}
	}
	return evDone
}

func (a *acc) result() Model {
	n := len(a.bbs)
	decisions := int(a.errs.d)
	m := Model{
		Name: a.name, Model: a.model, Hands: n,
		NetChips: int(math.Round(a.net)), BB100: a.bb100(), BB100CI: ci95(a.bbs), AIEVBB100: 100 * mean(a.aievBBs),
		VPIP: a.vpip.rate(), PFR: a.pfr.rate(), AF: a.af(), ThreeBet: a.threeBet.rate(),
		CBet: a.cbet.rate(), FoldToCBet: a.ftc.rate(), WTSD: a.wtsd.rate(), WSD: a.wsd.rate(),
		AvgBetPctPot: a.betPct.rate(), FoldCheckFree: a.checkFree.rate(),
		ErrorRate: a.errs.rate(), RetryRate: a.retry.rate(), MissRate: a.miss.rate(),
		CostUSD: a.cost, BiggestPotWon: a.potWon, BiggestPotLost: a.potLost,
		ByPosition: map[string]Position{}, CumulativeBB: curve(a.bbs), CumulativeAIEVBB: curve(a.aievBBs), Vs: map[string]Vs{},
	}
	if decisions > 0 {
		m.AvgLatencyMs = int(math.Round(a.latency / float64(decisions)))
	}
	for name, p := range a.pos {
		m.ByPosition[name] = Position{Hands: p.hands, VPIP: p.vpip.rate(), PFR: p.pfr.rate(), BB100: 100 * p.bb / float64(p.hands)}
	}
	for name, v := range a.vs {
		m.Vs[name] = Vs{Pots: v.pots, NetChips: int(math.Round(v.net)), Hands: v.hands}
	}
	return m
}

func (a *acc) bb100() float64 {
	if len(a.bbs) == 0 {
		return 0
	}
	return 100 * (a.bbSum / float64(len(a.bbs)))
}

func (a *acc) af() *float64 {
	if a.calls == 0 {
		return nil
	}
	af := a.aggr / a.calls
	return &af
}

func mean(xs []float64) float64 {
	if len(xs) == 0 {
		return 0
	}
	sum := 0.0
	for _, x := range xs {
		sum += x
	}
	return sum / float64(len(xs))
}

func ci95(bbs []float64) *[2]float64 {
	n := float64(len(bbs))
	if n < 2 {
		return nil
	}
	m, ss := mean(bbs), 0.0
	for _, x := range bbs {
		ss += (x - m) * (x - m)
	}
	half := 1.96 * math.Sqrt(ss/(n-1)) / math.Sqrt(n)
	return &[2]float64{100 * (m - half), 100 * (m + half)}
}

func curve(bbs []float64) [][2]float64 {
	n := len(bbs)
	step := 1
	if n+1 > maxCurvePoints {
		step = (n + maxCurvePoints - 3) / (maxCurvePoints - 2)
	}
	out := [][2]float64{{0, 0}}
	total := 0.0
	for i, x := range bbs {
		total += x
		if (i+1)%step == 0 || i == n-1 {
			out = append(out, [2]float64{float64(i + 1), total})
		}
	}
	return out
}
