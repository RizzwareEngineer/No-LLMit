package stats

import (
	"math"
	"slices"
	"sort"
	"time"
)

type Timeline struct {
	GeneratedAt   time.Time    `json:"generated_at"`
	Hands         int          `json:"hands"`
	Models        []string     `json:"models"`
	ProfileStep   int          `json:"profile_step"`
	Profiles      Rows[[]any]  `json:"profiles"`
	Matchups      Rows[[4]int] `json:"matchups"`
	Lineups       [][]int      `json:"lineups"`
	Tables        []string     `json:"tables"`
	LineupTables  []int        `json:"lineup_tables"`
	HandTables    []int        `json:"hand_tables"`
	TableMatchups Rows[[5]int] `json:"table_matchups"`
	TableNets     Rows[[4]int] `json:"table_nets"`
}

type Rows[R any] struct {
	Fields []string `json:"fields"`
	Rows   []R      `json:"rows"`
}

const ExactPlaces = 9

const (
	profileStep     = 25
	maxProfileSnaps = 120
	maxMatchupSteps = 1200
)

func ceilDiv(a, b int) int { return (a + b - 1) / b }

func windowEnd(hand, step, n int) int { return min(ceilDiv(hand, step)*step, n) }

func windowEnds(step, n int) []int {
	var out []int
	for e := step; e <= n; e += step {
		out = append(out, e)
	}
	if n%step != 0 {
		out = append(out, n)
	}
	return out
}

func (b *Builder) Timeline() Timeline {
	n := b.n
	var tl Timeline
	tl.Models = append([]string{}, b.names...)
	sort.Strings(tl.Models)
	index := make(map[string]int, len(tl.Models))
	for i, name := range tl.Models {
		index[name] = i
	}
	tl.Tables = append([]string{}, b.tkeys...)
	sort.Strings(tl.Tables)
	tindex := make(map[string]int, len(tl.Tables))
	for i, key := range tl.Tables {
		tindex[key] = i
	}
	tl.Hands = n
	tl.ProfileStep = profileStep
	if n > profileStep*maxProfileSnaps {
		tl.ProfileStep = ceilDiv(n, maxProfileSnaps)
	}
	tl.Profiles = Rows[[]any]{Fields: []string{"hand", "model", "hands", "bb100", "vpip", "pfr", "af"}, Rows: b.profileRows(tl.Models, tl.ProfileStep)}
	tl.Matchups = Rows[[4]int]{Fields: []string{"hand", "a", "b", "chips"}, Rows: [][4]int{}}
	tl.TableMatchups = Rows[[5]int]{Fields: []string{"hand", "table", "a", "b", "chips"}, Rows: [][5]int{}}
	tl.TableNets = Rows[[4]int]{Fields: []string{"hand", "table", "model", "chips"}, Rows: [][4]int{}}
	bucket := max(1, ceilDiv(n, maxMatchupSteps))
	for ma, name := range tl.Models {
		a := b.accs[name]
		for mb := ma + 1; mb < len(tl.Models); mb++ {
			if v := a.vs[tl.Models[mb]]; v != nil {
				b.seriesRows(v.events, bucket, func(e, d int) { tl.Matchups.Rows = append(tl.Matchups.Rows, [4]int{e, ma, mb, d}) })
			}
		}
	}
	slices.SortStableFunc(tl.Matchups.Rows, func(x, y [4]int) int { return x[0] - y[0] })
	for t, key := range tl.Tables {
		at := b.tables[key]
		for ma, name := range tl.Models {
			a := at.models[name]
			if a == nil {
				continue
			}
			b.seriesRows(a.events, bucket, func(e, d int) { tl.TableNets.Rows = append(tl.TableNets.Rows, [4]int{e, t, ma, d}) })
			for mb := ma + 1; mb < len(tl.Models); mb++ {
				if v := a.vs[tl.Models[mb]]; v != nil {
					b.seriesRows(v.events, bucket, func(e, d int) { tl.TableMatchups.Rows = append(tl.TableMatchups.Rows, [5]int{e, t, ma, mb, d}) })
				}
			}
		}
	}
	slices.SortStableFunc(tl.TableNets.Rows, func(x, y [4]int) int { return x[0] - y[0] })
	slices.SortStableFunc(tl.TableMatchups.Rows, func(x, y [5]int) int { return x[0] - y[0] })
	tableIndex := func(tid int) int {
		if tid < 0 {
			return -1
		}
		return tindex[b.tkeys[tid]]
	}
	tl.HandTables = make([]int, 0, len(b.byHand))
	for _, tid := range b.byHand {
		tl.HandTables = append(tl.HandTables, tableIndex(int(tid)))
	}
	tl.Lineups = make([][]int, 0, len(b.lineups))
	tl.LineupTables = make([]int, 0, len(b.lineups))
	for _, r := range b.lineups {
		row := make([]int, 1, len(r.ids)+1)
		row[0] = r.hand
		for _, id := range r.ids {
			row = append(row, index[b.names[id]])
		}
		slices.Sort(row[1:])
		tl.Lineups = append(tl.Lineups, row)
		tl.LineupTables = append(tl.LineupTables, tableIndex(r.table))
	}
	return tl
}

func (b *Builder) seriesRows(events []event, step int, emit func(e, d int)) {
	if len(events) == 0 {
		return
	}
	total, sent, cur := 0.0, 0, -1
	flush := func() {
		if d := b.chips(total) - sent; d != 0 {
			sent += d
			emit(cur, d)
		}
	}
	for _, ev := range events {
		e := windowEnd(int(ev.hand), step, b.n)
		if cur >= 0 && e != cur {
			flush()
		}
		cur = e
		total += ev.bbs
	}
	flush()
}

func (b *Builder) profileRows(models []string, step int) [][]any {
	ends := windowEnds(step, b.n)
	per := make([][][]any, len(models))
	for m, name := range models {
		a := b.accs[name]
		per[m] = make([][]any, len(ends))
		var vpip, pfr count
		var aggr, calls float64
		k := 0
		for w, e := range ends {
			for ; k < len(a.at) && int(a.at[k]) < e; k++ {
				p := a.prof[k]
				if p.flags&profOK != 0 {
					vpip.add(p.flags&profVPIP != 0)
					pfr.add(p.flags&profPFR != 0)
				}
				aggr += float64(p.aggr)
				calls += float64(p.calls)
			}
			if k == 0 {
				continue
			}
			var af *float64
			if calls != 0 {
				x := aggr / calls
				af = &x
			}
			per[m][w] = []any{e, m, k, Round(100*(a.bbCum[k-1]/float64(k)), ExactPlaces), roundPtr(vpip.rate(), 4), roundPtr(pfr.rate(), 4), roundPtr(af, 4)}
		}
	}
	out := [][]any{}
	for w := range ends {
		for m := range models {
			if r := per[m][w]; r != nil {
				out = append(out, r)
			}
		}
	}
	return out
}

func Round(x float64, places int) float64 {
	p := math.Pow10(places)
	return math.Round(x*p)/p + 0
}

func roundPtr(x *float64, places int) any {
	if x == nil {
		return nil
	}
	return Round(*x, places)
}
