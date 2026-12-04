package stats

import (
	"fmt"
	"math"
	"reflect"
	"strconv"
	"testing"

	"github.com/rizzwareengineer/no-LLMit/engine/history"
)

func tableOf(s Stats, key string) *Table {
	for i := range s.Tables {
		if s.Tables[i].Key == key {
			return &s.Tables[i]
		}
	}
	return nil
}

func againAt(h history.HandRecord, n int) history.HandRecord {
	h.HandID = fmt.Sprintf("%s-again-%d", h.HandID, n)
	h.StartedAt = h.StartedAt.Add(24 * 60 * 60 * 1e9)
	return h
}

func TestEachLiveTableGetsItsOwnMatrixOfOnlyItsHands(t *testing.T) {
	hands := fixtureHands(t)
	s := Compute(hands)
	if len(s.Tables) != 2 || s.Tables[0].Key != "10-20-200bb" || s.Tables[1].Key != "5-10-200bb" {
		t.Fatalf("tables %+v", s.Tables)
	}
	for _, tb := range s.Tables {
		n := 0
		for _, h := range hands {
			if h.TableKey == tb.Key {
				n++
			}
		}
		if tb.Hands != n {
			t.Errorf("%s: %d hands, want %d", tb.Key, tb.Hands, n)
		}
		for _, m := range tb.Models {
			dealt, net := 0, 0.0
			for _, h := range hands {
				for _, seat := range h.Seats {
					if h.TableKey == tb.Key && seat.Name == m.Name {
						dealt++
						net += float64(h.Result.Net[strconv.Itoa(seat.Seat)]*s.Scope.BigBlind) / float64(h.Config.BigBlind)
					}
				}
			}
			if m.Hands != dealt || m.NetChips != int(math.Round(net)) {
				t.Errorf("%s %s: %d hands and %d chips, want %d and %v", tb.Key, m.Name, m.Hands, m.NetChips, dealt, net)
			}
		}
	}
}

func TestPerTableCellsSumToTheAllTablesCell(t *testing.T) {
	hands := fixtureHands(t)
	hands = append(hands, againAt(hands[0], 0), againAt(hands[2], 2), againAt(hands[5], 5))
	s := Compute(hands)
	for _, m := range s.Models {
		hands, net := 0, 0
		for _, tb := range s.Tables {
			for _, tm := range tb.Models {
				if tm.Name == m.Name {
					hands += tm.Hands
					net += tm.NetChips
				}
			}
		}
		if hands != m.Hands || abs(net-m.NetChips) > len(s.Tables) {
			t.Errorf("%s: tables add to %d hands %d chips, all tables %d hands %d chips", m.Name, hands, net, m.Hands, m.NetChips)
		}
		for o, v := range m.Vs {
			var sum Vs
			for _, tb := range s.Tables {
				for _, tm := range tb.Models {
					if w, ok := tm.Vs[o]; ok && tm.Name == m.Name {
						sum.Hands += w.Hands
						sum.Pots += w.Pots
						sum.NetChips += w.NetChips
					}
				}
			}
			if sum.Hands != v.Hands || sum.Pots != v.Pots || abs(sum.NetChips-v.NetChips) > len(s.Tables) {
				t.Errorf("%s vs %s: tables add to %+v, all tables %+v", m.Name, o, sum, v)
			}
		}
	}
}

func TestHandsWithoutALiveTableCountOnlyInAllTables(t *testing.T) {
	hands := fixtureHands(t)
	for i := range hands {
		if hands[i].TableKey == "10-20-200bb" {
			hands[i].TableKey = ""
		}
	}
	s := Compute(hands)
	if len(s.Tables) != 1 || s.Tables[0].Key != "5-10-200bb" || s.Scope.Hands != 8 {
		t.Errorf("tables %+v over %d hands", s.Tables, s.Scope.Hands)
	}
}

func TestTheTimelineRebuildsEachTablesMatrixAtTheLastHand(t *testing.T) {
	hands := fixtureHands(t)
	hands = append(hands, againAt(hands[1], 1), againAt(hands[6], 6))
	s, tl := ComputeWithTimeline(hands)
	if !reflect.DeepEqual(tl.Tables, []string{"10-20-200bb", "5-10-200bb"}) || len(tl.LineupTables) != len(tl.Lineups) {
		t.Fatalf("tables %v, %d lineup tables for %d lineups", tl.Tables, len(tl.LineupTables), len(tl.Lineups))
	}
	for ti, key := range tl.Tables {
		tb := tableOf(s, key)
		for _, m := range tb.Models {
			mi, net, dealt := -1, 0, 0
			for i, name := range tl.Models {
				if name == m.Name {
					mi = i
				}
			}
			for _, r := range tl.TableNets.Rows {
				if r[1] == ti && r[2] == mi {
					net += r[3]
				}
			}
			for li, l := range tl.Lineups {
				if tl.LineupTables[li] != ti {
					continue
				}
				for _, x := range l[1:] {
					if x == mi {
						dealt += rowHands(tl, li, tl.Hands)
					}
				}
			}
			if net != m.NetChips || dealt != m.Hands {
				t.Errorf("%s %s: timeline gives %d chips over %d hands, stats %d over %d", key, m.Name, net, dealt, m.NetChips, m.Hands)
			}
			for o, v := range m.Vs {
				oi, sum := -1, 0
				for i, name := range tl.Models {
					if name == o {
						oi = i
					}
				}
				for _, r := range tl.TableMatchups.Rows {
					if r[1] == ti && r[2] == mi && r[3] == oi {
						sum += r[4]
					}
					if r[1] == ti && r[2] == oi && r[3] == mi {
						sum -= r[4]
					}
				}
				if mi < oi && sum != v.NetChips {
					t.Errorf("%s %s vs %s: timeline %d chips, stats %d", key, m.Name, o, sum, v.NetChips)
				}
			}
		}
	}
}

func abs(x int) int {
	if x < 0 {
		return -x
	}
	return x
}
