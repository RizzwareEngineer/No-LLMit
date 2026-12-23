package stats

import (
	"slices"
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
	models, modelAt := ranked(b.names)
	tables, tableAt := ranked(b.tkeys)
	step := profileStep
	if b.n > profileStep*maxProfileSnaps {
		step = ceilDiv(b.n, maxProfileSnaps)
	}
	tl := Timeline{
		Hands:         b.n,
		Models:        models,
		ProfileStep:   step,
		Profiles:      Rows[[]any]{Fields: []string{"hand", "model", "hands", "bb100", "vpip", "pfr", "af"}, Rows: b.profileRows(models, step)},
		Matchups:      Rows[[4]int]{Fields: []string{"hand", "a", "b", "chips"}, Rows: b.matchupRows(models)},
		Lineups:       make([][]int, 0, len(b.lineups)),
		Tables:        tables,
		LineupTables:  make([]int, 0, len(b.lineups)),
		HandTables:    make([]int, 0, len(b.byHand)),
		TableMatchups: Rows[[5]int]{Fields: []string{"hand", "table", "a", "b", "chips"}, Rows: b.tableMatchupRows(models, tables)},
		TableNets:     Rows[[4]int]{Fields: []string{"hand", "table", "model", "chips"}, Rows: b.tableNetRows(models, tables)},
	}
	tableIndex := func(tid int) int {
		if tid == noTable {
			return noTable
		}
		return tableAt[tid]
	}
	for _, tid := range b.byHand {
		tl.HandTables = append(tl.HandTables, tableIndex(int(tid)))
	}
	for _, r := range b.lineups {
		row := make([]int, 1, len(r.ids)+1)
		row[0] = r.hand
		for _, id := range r.ids {
			row = append(row, modelAt[id])
		}
		slices.Sort(row[1:])
		tl.Lineups = append(tl.Lineups, row)
		tl.LineupTables = append(tl.LineupTables, tableIndex(r.table))
	}
	return tl
}

func ranked(names []string) (sorted []string, at []int) {
	sorted = append([]string{}, names...)
	slices.Sort(sorted)
	at = make([]int, len(names))
	for id, name := range names {
		at[id], _ = slices.BinarySearch(sorted, name)
	}
	return sorted, at
}

func (b *Builder) matchupRows(models []string) [][4]int {
	rows := [][4]int{}
	for x, name := range models {
		b.eachPair(models, x, b.accs[name].vs, func(hand, y, chips int) { rows = append(rows, [4]int{hand, x, y, chips}) })
	}
	return inHandOrder(rows)
}

func (b *Builder) tableMatchupRows(models, tables []string) [][5]int {
	rows := [][5]int{}
	for t, key := range tables {
		for x, name := range models {
			if a := b.tables[key].models[name]; a != nil {
				b.eachPair(models, x, a.vs, func(hand, y, chips int) { rows = append(rows, [5]int{hand, t, x, y, chips}) })
			}
		}
	}
	return inHandOrder(rows)
}

func (b *Builder) tableNetRows(models, tables []string) [][4]int {
	rows := [][4]int{}
	for t, key := range tables {
		for x, name := range models {
			if a := b.tables[key].models[name]; a != nil {
				b.eachChange(a.events, func(hand, chips int) { rows = append(rows, [4]int{hand, t, x, chips}) })
			}
		}
	}
	return inHandOrder(rows)
}

func inHandOrder[R [4]int | [5]int](rows []R) []R {
	slices.SortStableFunc(rows, func(x, y R) int { return x[0] - y[0] })
	return rows
}

func (b *Builder) eachPair(models []string, x int, vs rivals, emit func(hand, y, chips int)) {
	for y := x + 1; y < len(models); y++ {
		if v := vs[models[y]]; v != nil {
			b.eachChange(v.events, func(hand, chips int) { emit(hand, y, chips) })
		}
	}
}

func (b *Builder) eachChange(events []event, emit func(hand, chips int)) {
	step := max(1, ceilDiv(b.n, maxMatchupSteps))
	total, sent := 0.0, 0
	for i, ev := range events {
		total += ev.bbs
		end := windowEnd(int(ev.hand), step, b.n)
		if i+1 < len(events) && windowEnd(int(events[i+1].hand), step, b.n) == end {
			continue
		}
		if chips := b.chips(total) - sent; chips != 0 {
			sent += chips
			emit(end, chips)
		}
	}
}

func (b *Builder) profileRows(models []string, step int) [][]any {
	out := [][]any{}
	for m, name := range models {
		a := b.accs[name]
		var preflop preflopCounts
		var af count
		k := 0
		for _, end := range windowEnds(step, b.n) {
			for ; k < len(a.at) && int(a.at[k]) < end; k++ {
				preflop.add(a.plays[k].facts)
				af.add(a.plays[k].aggr, a.plays[k].calls)
			}
			if k > 0 {
				out = append(out, []any{end, m, k, Round(100*cumMean(a.bbCum[:k]), ExactPlaces), orNull(preflop.vpip.rate()), orNull(preflop.pfr.rate()), orNull(af.rate())})
			}
		}
	}
	slices.SortStableFunc(out, func(x, y []any) int { return x[0].(int) - y[0].(int) })
	return out
}

func orNull(rate *float64) any {
	if rate == nil {
		return nil
	}
	return Round(*rate, ratePlaces)
}
