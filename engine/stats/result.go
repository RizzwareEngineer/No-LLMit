package stats

import (
	"math"
	"sort"
)

const maxCurvePoints = 200

func (b *Builder) chips(c chipSum, ref int) float64 {
	if r, ok := b.bbIDs[ref]; ok && r < len(c) {
		return c[r]
	}
	return 0
}

func (b *Builder) chipsInt(c chipSum, ref int) int { return int(math.Round(b.chips(c, ref))) }

func (b *Builder) scaleTo(ref int) []float64 {
	out := make([]float64, len(b.bbs))
	for id, bb := range b.bbs {
		out[id] = float64(ref) / float64(bb)
	}
	return out
}

func (b *Builder) biggest(p potMax, ref int) int {
	scale := b.scaleTo(ref)
	out := 0
	for id, v := range p {
		out = max(out, int(math.Round(float64(v)*scale[id])))
	}
	return out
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
	return t.hands, b.tableModels(t, t.ref, false)
}

func (b *Builder) tableModels(t *tableAccs, ref int, withVs bool) []TableModel {
	out := make([]TableModel, 0, len(t.models))
	for name, a := range t.models {
		m := TableModel{Name: name, Hands: a.hands, NetChips: b.chipsInt(a.net, ref)}
		switch {
		case a.hands == 0:
		case withVs:
			m.BB100 = 100 * a.bbSum / float64(a.hands)
		default:
			m.BB100 = 100 * (a.bbSum / float64(a.hands))
		}
		if withVs {
			m.Vs = map[string]Vs{}
			for o, v := range a.vs {
				m.Vs[o] = Vs{Pots: v.pots, NetChips: b.chipsInt(v.net, ref), Hands: v.hands}
			}
		}
		out = append(out, m)
	}
	sort.Slice(out, func(i, j int) bool {
		if out[i].NetChips != out[j].NetChips {
			return out[i].NetChips > out[j].NetChips
		}
		return out[i].Name < out[j].Name
	})
	return out
}

func (b *Builder) tableResults() []Table {
	var out []Table
	for key, t := range b.tables {
		out = append(out, Table{Key: key, Hands: t.hands, Models: b.tableModels(t, b.ref, true)})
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
