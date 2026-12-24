package stats

import (
	"testing"

	"github.com/rizzwareengineer/no-LLMit/engine/history"
)

func move(street string, seat int, kind string, stackBefore, toCall int) history.ActionRecord {
	return history.ActionRecord{Street: street, Seat: seat, Status: history.StatusOK, StackBefore: stackBefore, ToCall: toCall, Applied: history.AppliedAction{Type: kind}}
}

func TestTheReaderOfAHandNotesWhatEachSeatDid(t *testing.T) {
	raisedPot := []history.ActionRecord{
		move("preflop", 0, "RAISE", 1000, 10), move("preflop", 1, "CALL", 1000, 30), move("preflop", 2, "CALL", 1000, 20),
	}
	const (
		inPot    = factOKPre | factVPIP | factInPot | factSawFlop
		raiser   = inPot | factPFR
		caller   = inPot | factThreeOpp
		cbettor  = raiser | factCBetOpp | factCBet
		reraiser = caller | factThree | factPFR
	)
	for _, c := range []struct {
		name  string
		moves []history.ActionRecord
		want  [3]facts
	}{
		{"once a c-bet is raised, only the seat that acted before the raise faced the c-bet", append(raisedPot[:3:3],
			move("flop", 0, "BET", 970, 0), move("flop", 1, "RAISE", 970, 40), move("flop", 2, "FOLD", 970, 120), move("flop", 0, "FOLD", 930, 80),
		), [3]facts{cbettor, caller | factFTCOpp, caller}},
		{"each seat faces a c-bet once, also when it acts again on it", append(raisedPot[:3:3],
			move("flop", 0, "BET", 970, 0), move("flop", 1, "CALL", 970, 40), move("flop", 1, "FOLD", 930, 40), move("flop", 2, "FOLD", 970, 40),
		), [3]facts{cbettor, caller | factFTCOpp, caller | factFTCOpp | factFTC}},
		{"a bet before the raiser acts leaves no c-bet to make or face", append(raisedPot[:3:3],
			move("flop", 1, "BET", 970, 0), move("flop", 2, "FOLD", 970, 40), move("flop", 0, "RAISE", 970, 40), move("flop", 1, "FOLD", 930, 80),
		), [3]facts{raiser, caller, caller}},
		{"the raiser who checks has passed up the c-bet, and a later bet is none", append(raisedPot[:3:3],
			move("flop", 0, "CHECK", 970, 0), move("flop", 1, "CHECK", 970, 0), move("flop", 0, "BET", 970, 0), move("flop", 1, "FOLD", 970, 40),
		), [3]facts{raiser | factCBetOpp, caller, caller}},
		{"after a second raise before the flop nobody can 3-bet, and the c-bet is the last raiser's", []history.ActionRecord{
			move("preflop", 0, "RAISE", 1000, 10), move("preflop", 1, "RAISE", 1000, 30), move("preflop", 2, "CALL", 1000, 90), move("preflop", 0, "CALL", 970, 60),
			move("flop", 0, "CHECK", 910, 0), move("flop", 1, "BET", 900, 0), move("flop", 2, "FOLD", 900, 100), move("flop", 0, "CALL", 910, 100),
		}, [3]facts{raiser | factFTCOpp, reraiser | factCBetOpp | factCBet, inPot | factFTCOpp | factFTC}},
		{"a seat's first decision on a single raise is its one chance to 3-bet", []history.ActionRecord{
			move("preflop", 0, "RAISE", 1000, 10), move("preflop", 1, "CALL", 1000, 30), move("preflop", 1, "RAISE", 970, 0), move("preflop", 2, "CALL", 1000, 90),
		}, [3]facts{raiser, caller | factPFR, inPot}},
		{"the last raiser's all-in on the flop is a c-bet", append(raisedPot[:3:3],
			move("flop", 0, "ALL_IN", 970, 0), move("flop", 1, "FOLD", 970, 970), move("flop", 2, "ALL_IN", 970, 970),
		), [3]facts{cbettor, caller | factFTCOpp | factFTC, caller | factFTCOpp}},
		{"a raiser all-in before the flop has no c-bet to make, and a bet among the others is none", []history.ActionRecord{
			move("preflop", 0, "ALL_IN", 1000, 10), move("preflop", 1, "CALL", 3000, 1000), move("preflop", 2, "CALL", 3000, 990),
			move("flop", 1, "BET", 2000, 0), move("flop", 2, "FOLD", 2000, 40),
		}, [3]facts{raiser, caller, caller}},
	} {
		t.Run(c.name, func(t *testing.T) {
			h := Project(history.HandRecord{Seats: []history.SeatRecord{{Seat: 0}, {Seat: 1}, {Seat: 2}}, Board: []string{"2c", "7d", "9h"}, Actions: c.moves})
			for seat, want := range c.want {
				if got := h.seats[seat].facts; got != want {
					t.Errorf("seat %d: facts %014b, want %014b", seat, got, want)
				}
			}
		})
	}
}

func TestTheSizeOfAHandIsItsMainPotAndSidePotsWithoutTheUncalledChips(t *testing.T) {
	h := Project(history.HandRecord{Result: history.HandResult{
		Pots:     []history.PotRecord{{Amount: 90}, {Amount: 340}, {Amount: 60}},
		Uncalled: []history.UncalledRecord{{Seat: 0, Amount: 700}},
	}})
	if h.totalPot != 490 {
		t.Errorf("the hand counts as a pot of %d, want 490", h.totalPot)
	}
}
