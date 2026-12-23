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
		want := map[string][]TableModel{
			"10-20-200bb": {
				{Name: gpt, Hands: 3, NetChips: 465, BB100: 1550},
				{Name: llama, Hands: 3, NetChips: 85, BB100: 850.0 / 3},
				{Name: claude, Hands: 3, NetChips: -550, BB100: -5500.0 / 3},
			},
			"5-10-200bb": {
				{Name: gpt, Hands: 5, NetChips: 320, BB100: 640},
				{Name: claude, Hands: 5, NetChips: 80, BB100: 160},
				{Name: gemma, Hands: 5, NetChips: -400, BB100: -800},
			},
		}[tb.Key]
		for i, w := range want {
			if i >= len(tb.Models) {
				t.Errorf("%s: %d rows, want %d", tb.Key, len(tb.Models), len(want))
				break
			}
			if g := tb.Models[i]; g.Name != w.Name || g.Hands != w.Hands || g.NetChips != w.NetChips || !near(g.BB100, w.BB100) {
				t.Errorf("%s row %d: %s %d hands %d chips %v bb/100, want %s %d hands %d chips %v bb/100", tb.Key, i, g.Name, g.Hands, g.NetChips, g.BB100, w.Name, w.Hands, w.NetChips, w.BB100)
			}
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

func TestMixedBlindsMoveChipsOnlyBetweenModels(t *testing.T) {
	b := NewBuilder()
	untabled := 0
	for _, h := range generatedHands(t, 6000, 9) {
		if h.TableKey == "" {
			untabled++
		}
		b.Add(Project(h))
	}
	if len(b.blinds) != 4 || len(b.tables) != 4 || untabled == 0 {
		t.Fatalf("%d blinds, %d tables, %d hands at no table", len(b.blinds), len(b.tables), untabled)
	}
	type side struct {
		bbs float64
		vs  map[string]*vsAcc
	}
	scopes := map[string]map[string]side{"all tables": {}}
	for name, a := range b.accs {
		scopes["all tables"][name] = side{last(a.bbCum), a.vs}
	}
	for key, tb := range b.tables {
		scopes[key] = map[string]side{}
		for name, a := range tb.models {
			scopes[key][name] = side{a.bbs, a.vs}
		}
	}
	for scope, models := range scopes {
		sum, moved := 0.0, 0.0
		for name, m := range models {
			sum += m.bbs * float64(b.ref)
			for other, v := range m.vs {
				moved += math.Abs(v.bbs)
				if back := models[other].vs[name].bbs; back != -v.bbs {
					t.Errorf("%s: %s wins %v bb from %s, who wins %v bb back", scope, name, v.bbs, other, back)
				}
			}
		}
		if math.Abs(sum) > 1e-6 || moved == 0 {
			t.Errorf("%s: before rounding the models' chips add to %v with %v bb moved, want 0 and some", scope, sum, moved)
		}
	}
	s := b.Stats()
	t.Run("rounded chips add to zero within half a chip for each model", func(t *testing.T) {
		all := 0
		for _, m := range s.Models {
			all += m.NetChips
		}
		if 2*abs(all) > len(s.Models) {
			t.Errorf("all tables: %d models add to %d chips", len(s.Models), all)
		}
		for _, tb := range s.Tables {
			sum := 0
			for _, m := range tb.Models {
				sum += m.NetChips
			}
			if 2*abs(sum) > len(tb.Models) {
				t.Errorf("%s: %d models add to %d chips", tb.Key, len(tb.Models), sum)
			}
		}
	})
}
