package stats

import (
	"sort"
	"sync"
	"time"

	"github.com/rizzwareengineer/no-LLMit/engine/history"
)

type Hand struct {
	ID         string
	StartedAt  time.Time
	TableKey   string
	SmallBlind int
	BigBlind   int
	totalPot   int
	totalWon   float64
	flop       bool
	needsEV    bool
	ev         []float64
	seats      []seatFacts
}

type seatFacts struct {
	name, model, position word
	seat                  int32
	net                   int
	facts                 uint16
	decisions, missed     uint16
	freeChecks, freeFolds uint16
	aggr, calls           uint16
}

type word uint32

var (
	wordMu  sync.RWMutex
	wordIDs = map[string]word{"": 0}
	words   = []string{""}
)

func wordOf(s string) word {
	wordMu.RLock()
	w, ok := wordIDs[s]
	wordMu.RUnlock()
	if ok {
		return w
	}
	wordMu.Lock()
	defer wordMu.Unlock()
	if w, ok := wordIDs[s]; ok {
		return w
	}
	w = word(len(words))
	wordIDs[s] = w
	words = append(words, s)
	return w
}

func (w word) String() string {
	wordMu.RLock()
	defer wordMu.RUnlock()
	return words[w]
}

const (
	factOKPre uint16 = 1 << iota
	factVPIP
	factPFR
	factThreeOpp
	factThree
	factCBetOpp
	factCBet
	factFTCOpp
	factFTC
	factFoldedPre
	factInPot
	factShowdown
	factWonPot
)

func (s *seatFacts) has(f uint16) bool { return s.facts&f != 0 }

func (s *seatFacts) set(f uint16, on bool) {
	if on {
		s.facts |= f
	}
}

func (h Hand) NeedsEV() bool { return h.needsEV && h.ev == nil }

func (h Hand) aievNet() ([]float64, bool) {
	if h.needsEV && h.ev != nil {
		return h.ev, true
	}
	out := make([]float64, len(h.seats))
	for j, s := range h.seats {
		out[j] = float64(s.net)
	}
	return out, !h.needsEV
}

func (h Hand) aligned(nets map[int]float64) []float64 {
	out := make([]float64, len(h.seats))
	for j, s := range h.seats {
		out[j] = nets[int(s.seat)]
	}
	return out
}

func (h *Hand) SetEV(stored map[string]float64) {
	if h.needsEV && stored != nil {
		h.ev = h.aligned(seatNets(stored))
	}
}

var (
	internMu  sync.Mutex
	internTab = map[string]string{}
)

func intern(s string) string {
	if s == "" {
		return s
	}
	internMu.Lock()
	defer internMu.Unlock()
	if v, ok := internTab[s]; ok {
		return v
	}
	if len(internTab) >= 1<<14 {
		clear(internTab)
	}
	internTab[s] = s
	return s
}

func clamp16(n int) uint16 { return uint16(min(n, 1<<16-1)) }

func Project(h history.HandRecord) Hand {
	out := Hand{
		ID: h.HandID, StartedAt: h.StartedAt, TableKey: intern(h.TableKey), SmallBlind: h.Config.SmallBlind, BigBlind: h.Config.BigBlind,
		flop: len(h.Board) >= 3, needsEV: needsEV(h),
	}
	out.seats = make([]seatFacts, len(h.Seats))
	sh := make(map[int]*seatFacts, len(h.Seats))
	type counts struct{ decisions, missed, freeChecks, freeFolds, aggr, calls int }
	cn := make(map[*seatFacts]*counts, len(h.Seats))
	for i, s := range h.Seats {
		out.seats[i] = seatFacts{name: wordOf(s.Name), model: wordOf(s.Model), position: wordOf(s.Position), seat: int32(s.Seat), net: netOf(&h, s.Seat)}
		sh[s.Seat] = &out.seats[i]
		cn[&out.seats[i]] = &counts{}
	}

	raises, pfa := 0, -1
	flopBet, cbetMade, raisedAfterCbet, pfaActed := false, false, false, false
	ftcSeen := map[int]bool{}
	for _, act := range h.Actions {
		s := sh[act.Seat]
		if s == nil {
			continue
		}
		c := cn[s]
		ok := statusOK(act)
		aggr := aggressive(act)

		c.decisions++
		if missed(act) {
			c.missed++
		}
		if putsChipsIn(act) {
			s.set(factInPot, true)
		}
		if ok && checkLegal(act) {
			c.freeChecks++
			if act.Applied.Type == "FOLD" {
				c.freeFolds++
			}
		}

		switch act.Street {
		case "preflop":
			if act.Applied.Type == "FOLD" {
				s.set(factFoldedPre, true)
			}
			if ok {
				s.set(factOKPre, true)
				s.set(factVPIP, putsChipsIn(act))
				s.set(factPFR, aggr)
				if raises == 1 && !s.has(factThreeOpp) {
					s.set(factThreeOpp, true)
					s.set(factThree, aggr)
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
					s.set(factCBetOpp, true)
					s.set(factCBet, aggr)
				}
				cbetMade = aggr
			} else if cbetMade && !raisedAfterCbet && act.Seat != pfa && act.ToCall > 0 && !ftcSeen[act.Seat] {
				ftcSeen[act.Seat] = true
				if ok {
					s.set(factFTCOpp, true)
					s.set(factFTC, act.Applied.Type == "FOLD")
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
				c.aggr++
			} else if putsChipsIn(act) {
				c.calls++
			}
		}
	}
	for s, c := range cn {
		s.decisions, s.missed = clamp16(c.decisions), clamp16(c.missed)
		s.freeChecks, s.freeFolds, s.aggr, s.calls = clamp16(c.freeChecks), clamp16(c.freeFolds), clamp16(c.aggr), clamp16(c.calls)
	}

	for _, sd := range h.Result.Showdown {
		if s := sh[sd.Seat]; s != nil {
			s.set(factShowdown, true)
			s.set(factInPot, true)
		}
	}
	var put []int
	for _, c := range contributions(h) {
		put = append(put, c)
	}
	sort.Sort(sort.Reverse(sort.IntSlice(put)))
	for i, c := range put {
		out.totalPot += c
		if i == 0 && len(put) > 1 {
			out.totalPot -= c - put[1]
		}
	}
	for _, p := range h.Result.Pots {
		if s := sh[p.WinnerSeat]; s != nil {
			s.set(factWonPot, true)
		}
	}
	for _, n := range h.Result.Net {
		if n > 0 {
			out.totalWon += float64(n)
		}
	}
	if out.needsEV && h.AIEV != nil {
		out.ev = out.aligned(seatNets(h.AIEV))
	}
	return out
}
