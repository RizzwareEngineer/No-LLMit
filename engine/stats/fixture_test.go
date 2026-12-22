package stats

import (
	"math"
	"os"
	"reflect"
	"slices"
	"strconv"
	"testing"

	"github.com/rizzwareengineer/no-LLMit/engine/history"
)

const (
	claude = "Claude Haiku 5.5"
	gpt    = "GPT-OSS 20B"
	gemma  = "Gemma 3 12B"
	llama  = "Llama 3.1 8B"
)

func fixtureHands(t *testing.T) []history.HandRecord {
	t.Helper()
	f, err := os.Open("testdata/fixture_hands.jsonl")
	if err != nil {
		t.Fatal(err)
	}
	defer f.Close()
	hands, err := history.ReadHands(f)
	if err != nil || len(hands) != 8 {
		t.Fatalf("fixture: %d hands, %v", len(hands), err)
	}
	WarmAIEV(hands, -1)
	return hands
}

func fixtureModels(t *testing.T) map[string]Model {
	t.Helper()
	return modelsByName(Compute(fixtureHands(t)))
}

func modelsByName(s Stats) map[string]Model {
	out := map[string]Model{}
	for _, m := range s.Models {
		out[m.Name] = m
	}
	return out
}

func wantRate(t *testing.T, who string, got *float64, want float64) {
	t.Helper()
	if got == nil || !near(*got, want) {
		t.Errorf("%s: got %v, want %v", who, deref(got), want)
	}
}

func wantNull(t *testing.T, who string, got *float64) {
	t.Helper()
	if got != nil {
		t.Errorf("%s: got %v, want null", who, *got)
	}
}

func wantFloat(t *testing.T, who string, got, want float64) {
	t.Helper()
	if !near(got, want) {
		t.Errorf("%s: got %v, want %v", who, got, want)
	}
}

func TestFixtureScope(t *testing.T) {
	hands := fixtureHands(t)
	s := Compute(hands)
	t.Run("the scope counts every hand", func(t *testing.T) {
		if s.Scope.Hands != 8 {
			t.Errorf("hands %d, want 8", s.Scope.Hands)
		}
	})
	t.Run("the scope big blind is the one most hands were played at", func(t *testing.T) {
		if s.Scope.BigBlind != 10 {
			t.Errorf("big blind %d, want 10 (five hands at 10, three at 20)", s.Scope.BigBlind)
		}
	})

	t.Run("with as many hands at each big blind the bigger one is the scope's, whichever comes first or last, and a hand at 10 counts its chips twice", func(t *testing.T) {
		even := Compute([]history.HandRecord{hands[0], hands[2], hands[4], hands[1]})
		if even.Scope.BigBlind != 20 {
			t.Errorf("big blind %d, want 20", even.Scope.BigBlind)
		}
		if got := modelsByName(even)[gpt].NetChips; got != 1740 {
			t.Errorf("GPT net chips %d, want 1740 (-5*2 + 400*2 - 60 + 1010)", got)
		}
	})

	t.Run("a bigger blind becomes the scope's when played as often, not when played less often", func(t *testing.T) {
		if got := Compute([]history.HandRecord{hands[0], hands[2]}).Scope.BigBlind; got != 20 {
			t.Errorf("one hand at 10 then one at 20: big blind %d, want 20", got)
		}
		if got := Compute([]history.HandRecord{hands[0], hands[1], hands[2]}).Scope.BigBlind; got != 10 {
			t.Errorf("two hands at 10 then one at 20: big blind %d, want 10", got)
		}
	})

	t.Run("a hand all-in from the blinds with no decision needs no all-in EV", func(t *testing.T) {
		h := history.HandRecord{
			HandID: "blinds-all-in", TableID: "t", Config: history.HandConfig{SmallBlind: 5, BigBlind: 10},
			Seats:  []history.SeatRecord{{Seat: 0, Name: "A"}, {Seat: 1, Name: "B"}},
			Blinds: []history.BlindRecord{{Seat: 0, Amount: 5}, {Seat: 1, Amount: 10}},
			Board:  []string{"2c", "7d", "9h", "Js", "3s"},
			Result: history.HandResult{
				Pots:     []history.PotRecord{{Amount: 10, WinnerSeat: 1, PotNumber: 1}},
				Showdown: []history.ShowdownRecord{{Seat: 0, HoleCards: []string{"4c", "5d"}}, {Seat: 1, HoleCards: []string{"Ah", "Kd"}}},
				Net:      map[string]int{"0": -5, "1": 5},
			},
		}
		if ev := AIEV(h); ev != nil {
			t.Errorf("all-in EV %v, want none", ev)
		}
		if Compute([]history.HandRecord{h}).Partial {
			t.Error("partial")
		}
	})

	t.Run("a hand that ended before any showdown needs no all-in EV so it never makes the stats partial", func(t *testing.T) {
		if Compute(hands[:1]).Partial {
			t.Error("partial")
		}
	})
}

func TestNetChipsIsWonMinusPutInCountedAtTheScopeBigBlind(t *testing.T) {
	m := fixtureModels(t)
	for _, c := range []struct {
		name, why string
		want      int
	}{
		{claude, "Claude nets +80 at 10 and -1100 at 20, which is -550 at 10", -470},
		{gpt, "GPT nets +320 at 10 and +930 at 20, which is +465 at 10", 785},
		{gemma, "Gemma plays only at 10 and nets -400", -400},
		{llama, "Llama plays only at 20 and nets +170, which is +85 at 10", 85},
	} {
		t.Run(c.why, func(t *testing.T) {
			if got := m[c.name].NetChips; got != c.want {
				t.Errorf("net chips %d, want %d", got, c.want)
			}
		})
	}
	t.Run("the models' net chips add up to zero", func(t *testing.T) {
		if sum := m[claude].NetChips + m[gpt].NetChips + m[gemma].NetChips + m[llama].NetChips; sum != 0 {
			t.Errorf("sum %d", sum)
		}
	})
}

func TestHandsIsEveryHandTheModelWasDealtIn(t *testing.T) {
	m := fixtureModels(t)
	for name, want := range map[string]int{claude: 8, gpt: 8, gemma: 5, llama: 3} {
		t.Run(name+" was dealt in "+strconv.Itoa(want)+" hands", func(t *testing.T) {
			if m[name].Hands != want {
				t.Errorf("hands %d, want %d", m[name].Hands, want)
			}
		})
	}
	t.Run("each model carries the model id of its seat, also after a hand whose seats name none", func(t *testing.T) {
		hands := fixtureHands(t)
		bare := againAt(hands[0], 0)
		bare.Seats = slices.Clone(bare.Seats)
		for i := range bare.Seats {
			bare.Seats[i].Model = ""
		}
		m := modelsByName(Compute(append(hands, bare)))
		for name, want := range map[string]string{claude: "anthropic/claude-haiku-5.5", gpt: "openai/gpt-oss-20b", gemma: "google/gemma-3-12b-it", llama: "meta-llama/llama-3.1-8b-instruct"} {
			if got := m[name].Model; got != want {
				t.Errorf("%s model %q, want %q", name, got, want)
			}
		}
	})
}

func TestBB100IsBigBlindsWonPer100HandsWithEachHandInItsOwnBigBlind(t *testing.T) {
	m := fixtureModels(t)
	for _, c := range []struct {
		name, why string
		want      float64
	}{
		{claude, "Claude wins -47 bb over 8 hands, -587.5 bb/100", -587.5},
		{gpt, "GPT wins 78.5 bb over 8 hands, 981.25 bb/100", 981.25},
		{gemma, "Gemma wins -40 bb over 5 hands, -800 bb/100", -800},
		{llama, "Llama wins 8.5 bb over 3 hands, 283.33 bb/100", 850.0 / 3},
	} {
		t.Run(c.why, func(t *testing.T) { wantFloat(t, c.name, m[c.name].BB100, c.want) })
	}
}

func TestBB100ConfidenceIntervalIsTheNormalApproximation(t *testing.T) {
	m := fixtureModels(t)
	check := func(t *testing.T, name string, lo, hi float64) {
		t.Helper()
		ci := m[name].BB100CI
		if ci == nil || !near(ci[0], lo) || !near(ci[1], hi) {
			t.Errorf("%s ci %v, want [%v, %v]", name, ci, lo, hi)
		}
	}
	t.Run("Gemma's bb per hand -3 -39 0 3 -1 have mean -8 and sample variance 305 so the half width is 1.96 root 61", func(t *testing.T) {
		check(t, gemma, 100*(-8-1.96*math.Sqrt(61)), 100*(-8+1.96*math.Sqrt(61)))
	})

	t.Run("Claude's first two hands, 3.5 and -1 bb, have mean 1.25 and sample variance 10.125 so the half width is 1.96 times 2.25", func(t *testing.T) {
		check := func(t *testing.T, name string, lo, hi float64) {
			t.Helper()
			ci := modelsByName(Compute(fixtureHands(t)[:2]))[name].BB100CI
			if ci == nil || !near(ci[0], lo) || !near(ci[1], hi) {
				t.Errorf("%s ci %v, want [%v, %v]", name, ci, lo, hi)
			}
		}
		check(t, claude, -316, 566)
	})

	t.Run("one hand has no interval", func(t *testing.T) {
		if ci := modelsByName(Compute(fixtureHands(t)[:1]))[claude].BB100CI; ci != nil {
			t.Errorf("ci %v, want null", ci)
		}
	})
}

func TestAllInAdjustedBB100ScoresTheTurnAllInByEquity(t *testing.T) {
	m := fixtureModels(t)
	claudeEV := 21.0/22*2010 - 1000
	gptEV := 1.0/22*2010 - 1000
	t.Run("Claude's aces win 42 of the 44 rivers of the 2010 pot so the hand counts 21/22 of it less the 1000 put in", func(t *testing.T) {
		wantFloat(t, claude, m[claude].AIEVBB100, 100*(3+claudeEV/20)/8)
	})
	t.Run("GPT's kings win 2 of the 44 rivers so its river king counts 1/22 of the pot less the 1000 put in", func(t *testing.T) {
		wantFloat(t, gpt, m[gpt].AIEVBB100, 100*(28+gptEV/20)/8)
	})
	t.Run("a model in no all-in has its all-in adjusted bb/100 equal to its bb/100", func(t *testing.T) {
		wantFloat(t, gemma, m[gemma].AIEVBB100, -800)
		wantFloat(t, llama, m[llama].AIEVBB100, 850.0/3)
	})
	t.Run("all-in adjusted big blinds add up to zero over the models", func(t *testing.T) {
		sum := 0.0
		for _, x := range m {
			sum += x.AIEVBB100 * float64(x.Hands) / 100
		}
		wantFloat(t, "sum", sum, 0)
	})
	t.Run("all-in EVs that arrive after their hands complete the stats in any order, the first hand's included", func(t *testing.T) {
		e := claudeEV / 20
		for _, c := range []struct {
			name     string
			order    []int
			reversed bool
		}{{"first hand first", []int{0, 2}, false}, {"last hand first, the folded seat listed first", []int{2, 0}, true}} {
			fixture := fixtureHands(t)
			records := []history.HandRecord{fixture[4], fixture[2], againAt(fixture[4], 4)}
			b := NewBuilder(20)
			var full []Hand
			for i, r := range records {
				if c.reversed {
					r.Seats = slices.Clone(r.Seats)
					slices.Reverse(r.Seats)
				}
				h := Project(r)
				full = append(full, h)
				if i != 1 {
					h.ev = nil
				}
				b.Add(h)
			}
			if !b.Stats().Partial {
				t.Fatalf("%s: not partial before the all-in EVs arrived", c.name)
			}
			for _, i := range c.order {
				b.SetEV(i, full[i])
			}
			s := b.Stats()
			if s.Partial {
				t.Errorf("%s: still partial after the all-in EVs arrived", c.name)
			}
			m := modelsByName(s)[claude]
			wantFloat(t, c.name, m.AIEVBB100, 100*(2*e+4)/3)
			want := [][2]float64{{0, 0}, {1, e}, {2, e + 4}, {3, 2*e + 4}}
			for k, w := range want {
				if k >= len(m.CumulativeAIEVBB) || m.CumulativeAIEVBB[k][0] != w[0] || !near(m.CumulativeAIEVBB[k][1], w[1]) {
					t.Errorf("%s: Claude's all-in adjusted curve %v, want %v", c.name, m.CumulativeAIEVBB, want)
					break
				}
			}
		}
	})
	t.Run("before the all-in is worked out the stats are partial and count it at its result", func(t *testing.T) {
		hands := fixtureHands(t)
		hands[4].AIEV = nil
		s := Compute(hands)
		if !s.Partial {
			t.Error("not partial")
		}
		wantFloat(t, claude, modelsByName(s)[claude].AIEVBB100, -587.5)
	})
}

func TestProfileFiguresOfTheFixture(t *testing.T) {
	m := fixtureModels(t)
	t.Run("vpip is the share of hands with an own preflop decision where the model put chips in voluntarily", func(t *testing.T) {
		wantRate(t, "Claude 5 of 7, its timed-out fold not counted", m[claude].VPIP, 5.0/7)
		wantRate(t, "GPT 5 of 8", m[gpt].VPIP, 5.0/8)
		wantRate(t, "Gemma 4 of 4, its illegal fold not counted", m[gemma].VPIP, 1)
		wantRate(t, "Llama 1 of 3, its big blind check not voluntary", m[llama].VPIP, 1.0/3)
	})
	t.Run("pfr is the share of those hands where the model bet or raised preflop", func(t *testing.T) {
		wantRate(t, "Claude 2 of 7", m[claude].PFR, 2.0/7)
		wantRate(t, "GPT 3 of 8", m[gpt].PFR, 3.0/8)
		wantRate(t, "Gemma 2 of 4", m[gemma].PFR, 0.5)
		wantRate(t, "Llama 1 of 3", m[llama].PFR, 1.0/3)
	})
	t.Run("a 3-bet counts only when the player re-raises a single raise preflop with its first decision after it", func(t *testing.T) {
		wantRate(t, "Claude called one raise and re-raised another", m[claude].ThreeBet, 0.5)
		wantRate(t, "GPT folded to the one raise it faced first", m[gpt].ThreeBet, 0)
		wantRate(t, "Gemma folded once and re-raised twice", m[gemma].ThreeBet, 2.0/3)
		wantRate(t, "Llama folded to the one raise it faced", m[llama].ThreeBet, 0)
	})
	t.Run("af is postflop bets and raises over postflop calls and null with no calls", func(t *testing.T) {
		wantRate(t, "Claude 4 over 4, its all-in a bet", m[claude].AF, 1)
		wantRate(t, "GPT 5 over 3", m[gpt].AF, 5.0/3)
		wantRate(t, "Gemma 1 over 1", m[gemma].AF, 1)
		wantNull(t, "Llama bet once and never called", m[llama].AF)
	})
	t.Run("c-bet is the share of flops where the preflop raiser, first to bet, bet", func(t *testing.T) {
		wantRate(t, "Claude bet one of two", m[claude].CBet, 0.5)
		wantRate(t, "GPT bet its one", m[gpt].CBet, 1)
		wantRate(t, "Gemma bet its one", m[gemma].CBet, 1)
		wantNull(t, "Llama never raised preflop and saw a flop", m[llama].CBet)
	})
	t.Run("fold to c-bet is the share of c-bets faced that the model folded to", func(t *testing.T) {
		wantRate(t, "Claude called its one", m[claude].FoldToCBet, 0)
		wantRate(t, "GPT called its one", m[gpt].FoldToCBet, 0)
		wantRate(t, "Gemma folded to its one", m[gemma].FoldToCBet, 1)
		wantNull(t, "Llama never faced one", m[llama].FoldToCBet)
	})
	t.Run("wtsd is the share of hands seen past preflop with a flop that went to showdown", func(t *testing.T) {
		wantRate(t, "Claude 4 of 6", m[claude].WTSD, 4.0/6)
		wantRate(t, "GPT 5 of 5", m[gpt].WTSD, 1)
		wantRate(t, "Gemma 1 of 3", m[gemma].WTSD, 1.0/3)
		wantRate(t, "Llama 0 of 2, its free flop fold included", m[llama].WTSD, 0)
	})
	t.Run("w$sd is the share of showdowns where the model won a pot, a split included", func(t *testing.T) {
		wantRate(t, "Claude 3 of 4", m[claude].WSD, 0.75)
		wantRate(t, "GPT 3 of 5", m[gpt].WSD, 0.6)
		wantRate(t, "Gemma 0 of 1", m[gemma].WSD, 0)
		wantNull(t, "Llama never reached showdown", m[llama].WSD)
	})
	t.Run("fold when check free is the share of own decisions with check legal where the model folded", func(t *testing.T) {
		wantRate(t, "Claude 0 of 13", m[claude].FoldCheckFree, 0)
		wantRate(t, "GPT 0 of 10, its unparseable reply not counted", m[gpt].FoldCheckFree, 0)
		wantRate(t, "Gemma 0 of 5", m[gemma].FoldCheckFree, 0)
		wantRate(t, "Llama 1 of 3", m[llama].FoldCheckFree, 1.0/3)
	})
	t.Run("misses are the share of decisions still illegal or unreadable after the retry, provider timeouts not counted", func(t *testing.T) {
		wantRate(t, "Claude 0 of 25, its timeout not a miss", m[claude].MissRate, 0)
		wantRate(t, "GPT 1 of 24", m[gpt].MissRate, 1.0/24)
		wantRate(t, "Gemma 1 of 13", m[gemma].MissRate, 1.0/13)
		wantRate(t, "Llama 0 of 6", m[llama].MissRate, 0)
	})
	t.Run("the biggest pot won is the largest pot of a hand the model won chips in, at the scope big blind", func(t *testing.T) {
		for name, want := range map[string]int{claude: 150, gpt: 1005, gemma: 60, llama: 190} {
			if got := m[name].BiggestPotWon; got != want {
				t.Errorf("%s biggest pot won %d, want %d", name, got, want)
			}
		}
	})
	t.Run("the biggest pot lost is the largest pot of a hand the model put chips in and lost, a lost blind alone not counted", func(t *testing.T) {
		for name, want := range map[string]int{claude: 1005, gpt: 100, gemma: 790, llama: 0} {
			if got := m[name].BiggestPotLost; got != want {
				t.Errorf("%s biggest pot lost %d, want %d", name, got, want)
			}
		}
	})
	t.Run("a hand the model put chips in and broke even on is neither its biggest pot won nor lost", func(t *testing.T) {
		even := fixtureHands(t)[7]
		even.Result.Net = map[string]int{"0": 0, "1": 10, "2": -10}
		even.Result.Pots = []history.PotRecord{{Amount: 150, WinnerSeat: 1}}
		c := modelsByName(Compute([]history.HandRecord{even}))[claude]
		if c.BiggestPotWon != 0 || c.BiggestPotLost != 0 {
			t.Errorf("Claude won %d lost %d, want 0 and 0", c.BiggestPotWon, c.BiggestPotLost)
		}
	})
	t.Run("a bet on a flop with no preflop raiser is no c-bet, so folding or calling it is not counted", func(t *testing.T) {
		wantNull(t, "Gemma folding to GPT's bet in the limped pot", modelsByName(Compute(fixtureHands(t)[7:]))[gemma].FoldToCBet)
		l3 := modelsByName(Compute(fixtureHands(t)[3:4]))
		wantNull(t, "GPT raising Claude's bet in the limped pot", l3[gpt].FoldToCBet)
		wantNull(t, "Claude calling GPT's raise in the limped pot", l3[claude].FoldToCBet)
	})
	t.Run("an all-in for no more than the bet faced is a call, not aggression", func(t *testing.T) {
		wantRate(t, "GPT's only decisions in the all-in hand: a preflop raise, a flop bet and an all-in call", modelsByName(Compute(fixtureHands(t)[4:5]))[gpt].AF, 1)
	})

	t.Run("by position counts each position's hands, vpip, pfr and bb/100 apart", func(t *testing.T) {
		one, half, third, zero := 1.0, 0.5, 1.0/3, 0.0
		want := map[string]Position{
			"BTN": {Hands: 3, VPIP: &one, PFR: &half, BB100: 250},
			"SB":  {Hands: 2, VPIP: &one, PFR: &half, BB100: -200},
			"BB":  {Hands: 3, VPIP: &third, PFR: &zero, BB100: -5050.0 / 3},
		}
		got := m[claude].ByPosition
		if len(got) != 3 {
			t.Fatalf("positions %v", got)
		}
		for pos, w := range want {
			g := got[pos]
			if g.Hands != w.Hands || !near(g.BB100, w.BB100) || g.VPIP == nil || !near(*g.VPIP, *w.VPIP) || g.PFR == nil || !near(*g.PFR, *w.PFR) {
				t.Errorf("Claude %s: %d hands, vpip %v, pfr %v, bb100 %v; want %+v", pos, g.Hands, deref(g.VPIP), deref(g.PFR), g.BB100, w)
			}
		}
	})
}

func TestMatchupsShareEachLosersChipsAmongTheWinners(t *testing.T) {
	m := fixtureModels(t)
	cases := []struct {
		a, b, why string
		want      Vs
	}{
		{claude, gpt, "Claude and GPT shared 4 pots in 8 hands and Claude lost 420 chips to GPT", Vs{Pots: 4, NetChips: -420, Hands: 8}},
		{claude, gemma, "Claude won 35 chips from Gemma in 2 pots of 5 hands", Vs{Pots: 2, NetChips: 35, Hands: 5}},
		{claude, llama, "Claude lost 90 chips to Llama in 1 pot of 3 hands", Vs{Pots: 1, NetChips: -90, Hands: 3}},
		{gpt, gemma, "GPT won 365 chips from Gemma in 3 pots of 5 hands", Vs{Pots: 3, NetChips: 365, Hands: 5}},
		{gpt, llama, "GPT and Llama were dealt in 3 hands together but never both put chips in", Vs{Pots: 0, NetChips: 0, Hands: 3}},
	}
	for _, c := range cases {
		t.Run(c.why, func(t *testing.T) {
			if got, ok := m[c.a].Vs[c.b]; !ok || got != c.want {
				t.Errorf("%s vs %s %+v, want %+v", c.a, c.b, got, c.want)
			}
		})
	}
	t.Run("each pair's matchup is the mirror of the other side's", func(t *testing.T) {
		for a, ma := range m {
			for b, v := range ma.Vs {
				if w, ok := m[b].Vs[a]; !ok || w.Pots != v.Pots || w.Hands != v.Hands || w.NetChips != -v.NetChips {
					t.Errorf("%s vs %s %+v, %s vs %s %+v", a, b, v, b, a, w)
				}
			}
		}
	})
	t.Run("a pair never dealt in together has no matchup", func(t *testing.T) {
		if _, ok := m[gemma].Vs[llama]; ok {
			t.Error("Gemma has a matchup with Llama")
		}
		if _, ok := m[llama].Vs[gemma]; ok {
			t.Error("Llama has a matchup with Gemma")
		}
		if len(m[claude].Vs) != 3 || len(m[gemma].Vs) != 2 || len(m[llama].Vs) != 2 {
			t.Errorf("opponents: Claude %d, Gemma %d, Llama %d", len(m[claude].Vs), len(m[gemma].Vs), len(m[llama].Vs))
		}
	})
	t.Run("a pair's bb/100 cell is its net chips over the scope big blind per 100 hands together", func(t *testing.T) {
		cell := func(a, b string) float64 {
			v := m[a].Vs[b]
			return 100 * float64(v.NetChips) / 10 / float64(v.Hands)
		}
		wantFloat(t, "Claude vs GPT", cell(claude, gpt), -525)
		wantFloat(t, "GPT vs Gemma", cell(gpt, gemma), 730)
		wantFloat(t, "Claude vs Gemma", cell(claude, gemma), 70)
		wantFloat(t, "Claude vs Llama", cell(claude, llama), -300)
	})
}

func TestTimelineOfTheFixture(t *testing.T) {
	s, tl := ComputeWithTimeline(fixtureHands(t))

	t.Run("each change row is the chips moved at its hand, at the scope big blind, in hand order", func(t *testing.T) {
		matchups := [][4]int{{1, 0, 2, 30}, {2, 1, 2, 390}, {3, 0, 1, 30}, {4, 0, 1, 50}, {5, 0, 1, -500}, {6, 1, 2, -30}, {7, 0, 3, -90}, {8, 0, 2, 5}, {8, 1, 2, 5}}
		tableMatchups := [][5]int{{1, 1, 0, 2, 30}, {2, 1, 1, 2, 390}, {3, 0, 0, 1, 30}, {4, 1, 0, 1, 50}, {5, 0, 0, 1, -500}, {6, 1, 1, 2, -30}, {7, 0, 0, 3, -90}, {8, 1, 0, 2, 5}, {8, 1, 1, 2, 5}}
		tableNets := [][4]int{
			{1, 1, 0, 35}, {1, 1, 1, -5}, {1, 1, 2, -30},
			{2, 1, 0, -10}, {2, 1, 1, 400}, {2, 1, 2, -390},
			{3, 0, 0, 40}, {3, 0, 1, -30}, {3, 0, 3, -10},
			{4, 1, 0, 50}, {4, 1, 1, -50},
			{5, 0, 0, -500}, {5, 0, 1, 505}, {5, 0, 3, -5},
			{6, 1, 1, -30}, {6, 1, 2, 30},
			{7, 0, 0, -90}, {7, 0, 1, -10}, {7, 0, 3, 100},
			{8, 1, 0, 5}, {8, 1, 1, 5}, {8, 1, 2, -10},
		}
		if !reflect.DeepEqual(tl.Models, []string{claude, gpt, gemma, llama}) || !reflect.DeepEqual(tl.Tables, []string{"10-20-200bb", "5-10-200bb"}) {
			t.Fatalf("models %v, tables %v", tl.Models, tl.Tables)
		}
		if !reflect.DeepEqual(tl.Matchups.Rows, matchups) {
			t.Errorf("matchups\n %v\nwant\n %v", tl.Matchups.Rows, matchups)
		}
		if !reflect.DeepEqual(tl.TableMatchups.Rows, tableMatchups) {
			t.Errorf("table matchups\n %v\nwant\n %v", tl.TableMatchups.Rows, tableMatchups)
		}
		if !reflect.DeepEqual(tl.TableNets.Rows, tableNets) {
			t.Errorf("table nets\n %v\nwant\n %v", tl.TableNets.Rows, tableNets)
		}
	})

	t.Run("past 1200 hands each change row sums two hands and sits at the second", func(t *testing.T) {
		first := fixtureHands(t)[0]
		hands := make([]history.HandRecord, 1202)
		for i := range hands {
			hands[i] = againAt(first, i)
		}
		_, tl := ComputeWithTimeline(hands)
		want := make([][4]int, 601)
		for i := range want {
			want[i] = [4]int{2 * (i + 1), 0, 2, 60}
		}
		if !reflect.DeepEqual(tl.Matchups.Rows, want) {
			t.Errorf("%d matchup rows, first %v, last %v; want Claude over Gemma +60 at every second hand from 2 to 1202", len(tl.Matchups.Rows), tl.Matchups.Rows[:min(2, len(tl.Matchups.Rows))], tl.Matchups.Rows[max(0, len(tl.Matchups.Rows)-2):])
		}
	})

	t.Run("a profile snapshot every 25 hands counts only the hands up to it", func(t *testing.T) {
		first := fixtureHands(t)[0]
		row := func(hand, model, hands int, bb100, vpip, pfr float64) []any {
			return []any{hand, model, hands, bb100, vpip, pfr, nil}
		}
		for _, c := range []struct {
			n    int
			want [][]any
		}{
			{25, [][]any{row(25, 0, 25, 350, 1, 1), row(25, 1, 25, -50, 0, 0), row(25, 2, 25, -300, 1, 0)}},
			{26, [][]any{row(25, 0, 25, 350, 1, 1), row(25, 1, 25, -50, 0, 0), row(25, 2, 25, -300, 1, 0),
				row(26, 0, 26, 350, 1, 1), row(26, 1, 26, -50, 0, 0), row(26, 2, 26, -300, 1, 0)}},
		} {
			hands := make([]history.HandRecord, c.n)
			for i := range hands {
				hands[i] = againAt(first, i)
			}
			_, tl := ComputeWithTimeline(hands)
			if !reflect.DeepEqual(tl.Profiles.Rows, c.want) {
				t.Errorf("%d hands: profiles\n %v\nwant\n %v", c.n, tl.Profiles.Rows, c.want)
			}
		}
	})

	m := modelsByName(s)
	t.Run("the cumulative curve is the running total in big blinds after each of the model's own hands", func(t *testing.T) {
		want := map[string][][2]float64{
			claude: {{0, 0}, {1, 3.5}, {2, 2.5}, {3, 6.5}, {4, 11.5}, {5, -38.5}, {6, -38.5}, {7, -47.5}, {8, -47}},
			gpt:    {{0, 0}, {1, -0.5}, {2, 39.5}, {3, 36.5}, {4, 31.5}, {5, 82}, {6, 79}, {7, 78}, {8, 78.5}},
			gemma:  {{0, 0}, {1, -3}, {2, -42}, {3, -42}, {4, -39}, {5, -40}},
			llama:  {{0, 0}, {1, -1}, {2, -1.5}, {3, 8.5}},
		}
		for name, w := range want {
			if !reflect.DeepEqual(m[name].CumulativeBB, w) {
				t.Errorf("%s curve %v, want %v", name, m[name].CumulativeBB, w)
			}
		}
	})
	t.Run("the all-in adjusted curve moves by the equity share at the all-in and by the result elsewhere", func(t *testing.T) {
		c := m[claude].CumulativeAIEVBB
		at5 := 11.5 + (21.0/22*2010-1000)/20
		if len(c) != 9 || c[4] != [2]float64{4, 11.5} || c[5][0] != 5 || !near(c[5][1], at5) || !near(c[7][1], at5-9) || !near(c[8][1], at5-8.5) {
			t.Errorf("Claude all-in adjusted curve %v, want %v at hand 5", c, at5)
		}
	})
}

func TestStatsListModelsByNetChipsMostFirst(t *testing.T) {
	hands := fixtureHands(t)
	names := func(s Stats) []string {
		var out []string
		for _, m := range s.Models {
			out = append(out, m.Name)
		}
		return out
	}
	t.Run("GPT +785, Llama +85, Gemma -400, Claude -470", func(t *testing.T) {
		if got := names(Compute(hands)); !reflect.DeepEqual(got, []string{gpt, llama, gemma, claude}) {
			t.Errorf("order %v", got)
		}
	})
	t.Run("a tie on net chips goes to the name first in alphabetical order", func(t *testing.T) {
		if got := names(Compute(hands[7:])); !reflect.DeepEqual(got, []string{claude, gpt, gemma}) {
			t.Errorf("order %v, want Claude and GPT tied at +5, then Gemma -10", got)
		}
	})
	t.Run("a table's rows tie on net chips in alphabetical order too", func(t *testing.T) {
		var got []string
		for _, m := range Compute(hands[7:]).Tables[0].Models {
			got = append(got, m.Name)
		}
		if !reflect.DeepEqual(got, []string{claude, gpt, gemma}) {
			t.Errorf("order %v, want Claude and GPT tied at +5, then Gemma -10", got)
		}
	})
}
