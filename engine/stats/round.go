package stats

import (
	"maps"
	"math"
	"slices"
)

const (
	ExactPlaces = 9
	ratePlaces  = 4
	curvePlaces = 2
)

func Round(x float64, places int) float64 {
	p := math.Pow10(places)
	return math.Round(x*p)/p + 0
}

func (s Stats) Rounded() Stats {
	s.Models = slices.Clone(s.Models)
	for i := range s.Models {
		s.Models[i].round()
	}
	s.Tables = slices.Clone(s.Tables)
	for i := range s.Tables {
		t := &s.Tables[i]
		t.Models = slices.Clone(t.Models)
		for j := range t.Models {
			t.Models[j].BB100 = Round(t.Models[j].BB100, ExactPlaces)
		}
	}
	return s
}

func (m *Model) round() {
	m.BB100, m.AIEVBB100 = Round(m.BB100, ExactPlaces), Round(m.AIEVBB100, ExactPlaces)
	if ci := m.BB100CI; ci != nil {
		m.BB100CI = &[2]float64{Round(ci[0], ExactPlaces), Round(ci[1], ExactPlaces)}
	}
	for _, rate := range []**float64{&m.VPIP, &m.PFR, &m.ThreeBet, &m.AF, &m.CBet, &m.FoldToCBet, &m.WTSD, &m.WSD, &m.FoldCheckFree, &m.MissRate} {
		*rate = roundRate(*rate)
	}
	m.ByPosition = maps.Clone(m.ByPosition)
	for name, p := range m.ByPosition {
		p.VPIP, p.PFR, p.BB100 = roundRate(p.VPIP), roundRate(p.PFR), Round(p.BB100, ExactPlaces)
		m.ByPosition[name] = p
	}
	m.CumulativeBB, m.CumulativeAIEVBB = roundCurve(m.CumulativeBB), roundCurve(m.CumulativeAIEVBB)
}

func roundRate(x *float64) *float64 {
	if x == nil {
		return nil
	}
	r := Round(*x, ratePlaces)
	return &r
}

func roundCurve(points [][2]float64) [][2]float64 {
	out := slices.Clone(points)
	for i := range out {
		places := curvePlaces
		if i == len(out)-1 {
			places = ExactPlaces
		}
		out[i][1] = Round(out[i][1], places)
	}
	return out
}
