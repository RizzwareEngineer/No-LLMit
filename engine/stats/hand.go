package stats

import (
	"maps"
	"math"
	"slices"
	"time"
	"unique"

	"github.com/rizzwareengineer/no-LLMit/engine/game"
	"github.com/rizzwareengineer/no-LLMit/engine/history"
)

type Hand struct {
	ID        string
	StartedAt time.Time
	TableKey  unique.Handle[string]
	blind     int
	totalPot  int
	totalWon  float64
	seats     []seatFacts
}

func (h *Hand) inBlinds(chips float64) float64 { return chips / float64(h.blind) }

func (h *Hand) wonFrom(s, other *seatFacts) float64 {
	if s.net > 0 == (other.net > 0) || s.net == 0 || other.net == 0 {
		return 0
	}
	moved := float64(-s.net) * float64(other.net) / h.totalWon
	return h.inBlinds(math.Copysign(moved, float64(s.net)))
}

type seatFacts struct {
	name, model, position unique.Handle[string]
	net                   int
	ev                    float64
	play
	decisions, missed     uint16
	freeChecks, freeFolds uint16
}

type play struct {
	facts
	aggr, calls uint16
}

type facts uint16

const (
	factOKPre facts = 1 << iota
	factVPIP
	factPFR
	factThreeOpp
	factThree
	factCBetOpp
	factCBet
	factFTCOpp
	factFTC
	factFoldedPre
	factSawFlop
	factInPot
	factShowdown
	factWonPot
)

func (f facts) has(x facts) bool { return f&x != 0 }

func (f *facts) set(x facts, on bool) {
	if on {
		*f |= x
	}
}

func Project(h history.HandRecord) Hand {
	out := Hand{ID: h.HandID, StartedAt: h.StartedAt, TableKey: unique.Make(h.TableKey), blind: max(h.Config.BigBlind, 1)}
	out.seats = make([]seatFacts, len(h.Seats))
	bySeat := make(map[int]*seatFacts, len(h.Seats))
	for i, s := range h.Seats {
		out.seats[i] = seatFacts{name: unique.Make(s.Name), model: unique.Make(s.Model), position: unique.Make(s.Position), net: h.Result.Net[s.Seat], ev: h.AIEV[s.Seat]}
		bySeat[s.Seat] = &out.seats[i]
	}
	var r reader
	for i := range h.Actions {
		act := &h.Actions[i]
		if s := bySeat[act.Seat]; s != nil {
			r.read(s, act)
		}
	}
	out.settle(h, bySeat)
	return out
}

func (h *Hand) settle(rec history.HandRecord, bySeat map[int]*seatFacts) {
	for i := range h.seats {
		s := &h.seats[i]
		s.set(factSawFlop, len(rec.Board) >= 3 && !s.has(factFoldedPre))
	}
	for _, sd := range rec.Result.Showdown {
		if s := bySeat[sd.Seat]; s != nil {
			s.set(factShowdown|factInPot, true)
		}
	}
	for _, p := range rec.Result.Pots {
		for _, winner := range p.WinnerSeats {
			if s := bySeat[winner]; s != nil {
				s.set(factWonPot, true)
			}
		}
	}
	for _, n := range rec.Result.Net {
		h.totalWon += float64(max(n, 0))
	}
	h.totalPot = calledPot(slices.Sorted(maps.Values(contributions(rec))))
}

func calledPot(put []int) int {
	total := 0
	for _, c := range put {
		total += c
	}
	if n := len(put); n > 1 {
		total -= put[n-1] - put[n-2]
	}
	return total
}

type reader struct {
	raises      int
	raiser      *seatFacts
	raiserActed bool
	flopBets    int
	cbet        bool
	facedCBet   []*seatFacts
}

func (r *reader) read(s *seatFacts, act *history.ActionRecord) {
	s.decisions++
	if missed(act) {
		s.missed++
	}
	s.set(factInPot, putsChipsIn(act))
	if statusOK(act) && checkLegal(act) {
		s.freeChecks++
		if folds(act) {
			s.freeFolds++
		}
	}
	if act.Street == "preflop" {
		r.preflop(s, act)
		return
	}
	if act.Street == "flop" {
		r.flop(s, act)
	}
	if statusOK(act) {
		s.countPostflop(act)
	}
}

func (r *reader) preflop(s *seatFacts, act *history.ActionRecord) {
	aggr := aggressive(act)
	s.set(factFoldedPre, folds(act))
	if statusOK(act) {
		s.set(factOKPre, true)
		s.set(factVPIP, putsChipsIn(act))
		s.set(factPFR, aggr)
		if r.raises == 1 && !s.has(factThreeOpp) {
			s.set(factThreeOpp, true)
			s.set(factThree, aggr)
		}
	}
	if aggr {
		r.raises++
		r.raiser = s
	}
}

func (r *reader) flop(s *seatFacts, act *history.ActionRecord) {
	aggr, ok := aggressive(act), statusOK(act)
	if s == r.raiser {
		if !r.raiserActed && r.flopBets == 0 {
			s.set(factCBetOpp, ok)
			s.set(factCBet, ok && aggr)
			r.cbet = aggr
		}
		r.raiserActed = true
	} else if r.cbet && r.flopBets == 1 && act.ToCall > 0 && !slices.Contains(r.facedCBet, s) {
		r.facedCBet = append(r.facedCBet, s)
		s.set(factFTCOpp, ok)
		s.set(factFTC, ok && folds(act))
	}
	if aggr {
		r.flopBets++
	}
}

func (p *play) countPostflop(act *history.ActionRecord) {
	if aggressive(act) {
		p.aggr++
	} else if putsChipsIn(act) {
		p.calls++
	}
}

func folds(a *history.ActionRecord) bool { return a.Applied.Type == "FOLD" }

func aggressive(a *history.ActionRecord) bool {
	switch a.Applied.Type {
	case "BET", "RAISE":
		return true
	case "ALL_IN":
		return a.StackBefore > a.ToCall
	}
	return false
}

func statusOK(a *history.ActionRecord) bool { return a.Status == history.StatusOK }

func missed(a *history.ActionRecord) bool {
	return a.Status == history.StatusIllegal || a.Status == history.StatusUnparseable
}

func putsChipsIn(a *history.ActionRecord) bool {
	switch a.Applied.Type {
	case "CALL", "BET", "RAISE", "ALL_IN":
		return true
	}
	return false
}

func checkLegal(a *history.ActionRecord) bool {
	return slices.ContainsFunc(a.LegalActions, func(l game.LLMValidAction) bool { return l.Type == "CHECK" })
}
