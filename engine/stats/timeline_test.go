package stats

import (
	"encoding/json"
	"fmt"
	"maps"
	"math"
	"math/rand"
	"reflect"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/rizzwareengineer/no-LLMit/engine/history"
)

func syntheticHands(n int) []history.HandRecord {
	rng := rand.New(rand.NewSource(1))
	names := []string{"Claude", "GPT", "Gemma", "Llama", "Mistral", "DeepSeek", "Phi", "Qwen", "Cohere"}
	positions := []string{"BTN", "SB", "BB", "UTG", "UTG1", "MP", "LJ", "HJ", "CO"}
	start := time.Date(2026, 11, 1, 0, 0, 0, 0, time.UTC)
	act := func(street string, seat int, kind string, amount int) history.ActionRecord {
		return history.ActionRecord{Street: street, Seat: seat, Status: "ok", ToCall: amount, StackBefore: 2000,
			PotBefore: 15, Applied: history.AppliedAction{Type: kind, Amount: amount}}
	}
	hands := make([]history.HandRecord, n)
	for i := range hands {
		h := history.HandRecord{
			HandID: fmt.Sprintf("syn-%06d", i), TableID: "syn", Config: history.HandConfig{BigBlind: 10},
			StartedAt: start.Add(time.Duration(i) * time.Minute), Result: history.HandResult{Net: map[int]int{}},
		}
		for s, name := range names {
			h.Seats = append(h.Seats, history.SeatRecord{Seat: s, Name: name, Position: positions[(s+i)%9]})
		}
		sb, bb := (1+9-i%9)%9, (2+9-i%9)%9
		h.Blinds = []history.BlindRecord{{Seat: sb, Amount: 5}, {Seat: bb, Amount: 10}}
		in := rng.Perm(9)[:[]int{1, 2, 2, 2, 3, 3, 4}[rng.Intn(7)]]
		inPot := map[int]bool{}
		for j, s := range in {
			inPot[s] = true
			kind := "CALL"
			if j == 0 {
				kind = "RAISE"
			}
			h.Actions = append(h.Actions, act("preflop", s, kind, 30))
		}
		for s := range names {
			if !inPot[s] {
				h.Actions = append(h.Actions, act("preflop", s, "FOLD", 0))
				h.Result.Net[s] = -map[int]int{sb: 5, bb: 10}[s]
			}
		}
		if len(in) == 1 {
			h.Result.Net[in[0]] = 15
			h.AIEV = AIEV(h)
			hands[i] = h
			continue
		}
		h.Board = []string{"2c", "7d", "9h", "Js", "3s"}
		bet := 10 * (1 + rng.Intn(50))
		h.Actions = append(h.Actions, act("flop", in[0], "BET", bet))
		for _, s := range in[1:] {
			h.Actions = append(h.Actions, act("flop", s, "CALL", bet))
		}
		winners := in[:1]
		if len(in) > 2 && rng.Intn(10) == 0 {
			winners = in[:2]
		}
		pot := 0
		for s := range names {
			pot -= h.Result.Net[s]
		}
		for _, s := range in[len(winners):] {
			h.Result.Net[s] = -(30 + bet)
			pot += 30 + bet
		}
		for _, s := range in {
			h.Result.Showdown = append(h.Result.Showdown, history.ShowdownRecord{Seat: s})
		}
		share := pot / len(winners)
		for k, s := range winners {
			h.Result.Net[s] = share
			if k == 0 {
				h.Result.Net[s] += pot - share*len(winners)
			}
		}
		h.Result.Pots = []history.PotRecord{{Amount: pot, EligibleSeats: in, WinnerSeats: winners}}
		h.AIEV = AIEV(h)
		hands[i] = h
	}
	return hands
}

func profileRows(tl Timeline, hand int) map[string][]any {
	out := map[string][]any{}
	for _, r := range tl.Profiles.Rows {
		if r[0] == hand {
			out[tl.Models[r[1].(int)]] = r
		}
	}
	return out
}

func TestTimelineEndsAtTheTotals(t *testing.T) {
	for _, n := range []int{7, 900, 10000} {
		hands := syntheticHands(n)
		s, tl := ComputeWithTimeline(hands)
		if !reflect.DeepEqual(s, Compute(hands)) {
			t.Fatalf("n=%d: the shared pass changed Compute", n)
		}
		if tl.Hands != n || len(tl.Models) != 9 {
			t.Fatalf("n=%d: hands %d models %v", n, tl.Hands, tl.Models)
		}

		last := profileRows(tl, n)
		val := func(x any) *float64 {
			if x == nil {
				return nil
			}
			f := x.(float64)
			return &f
		}
		closeTo := func(got any, want *float64, tol float64) bool {
			g := val(got)
			return (g == nil) == (want == nil) && (g == nil || math.Abs(*g-*want) <= tol)
		}
		for _, m := range s.Models {
			r := last[m.Name]
			if r == nil || r[2] != m.Hands || !closeTo(r[3], &m.BB100, 0.005) || !closeTo(r[4], m.VPIP, 5e-5) ||
				!closeTo(r[5], m.PFR, 5e-5) || !closeTo(r[6], m.AF, 5e-5) {
				t.Errorf("n=%d %s: last snapshot %v, totals hands %d bb100 %v vpip %v pfr %v af %v",
					n, m.Name, r, m.Hands, m.BB100, deref(m.VPIP), deref(m.PFR), deref(m.AF))
			}
		}

		sum := map[[2]string]int{}
		for _, r := range tl.Matchups.Rows {
			a, b := tl.Models[r[1]], tl.Models[r[2]]
			if r[1] >= r[2] || r[3] == 0 {
				t.Fatalf("pair out of order or no change: %v", r)
			}
			sum[[2]string{a, b}] += r[3]
			sum[[2]string{b, a}] -= r[3]
		}
		for _, m := range s.Models {
			for other, v := range m.Vs {
				if sum[[2]string{m.Name, other}] != v.NetChips {
					t.Errorf("n=%d %s vs %s: matchups sum %d, vs %d", n, m.Name, other, sum[[2]string{m.Name, other}], v.NetChips)
				}
			}
		}

		for _, m := range s.Models {
			for other, v := range m.Vs {
				if got := handsTogether(tl, m.Name, other, n); got != v.Hands {
					t.Errorf("n=%d %s with %s: lineups give %d hands together, vs %d", n, m.Name, other, got, v.Hands)
				}
			}
		}

		snaps, points := map[any]bool{}, map[int]bool{}
		for _, r := range tl.Profiles.Rows {
			snaps[r[0]] = true
		}
		for _, r := range tl.Matchups.Rows {
			points[r[0]] = true
		}
		if len(snaps) > maxProfileSnaps || len(points) > maxMatchupSteps || (n <= 3000 && tl.ProfileStep != 25) {
			t.Errorf("n=%d: %d snapshots (step %d), %d change points", n, len(snaps), tl.ProfileStep, len(points))
		}
		if n == 900 && (len(snaps) != 36 || !snaps[25]) {
			t.Errorf("900 hands: %d snapshots", len(snaps))
		}

		if n == 900 {
			requireEveryField(t, tl)
		}

		if n == 10000 {
			p, _ := json.Marshal(tl.Profiles)
			m, _ := json.Marshal(tl.Matchups)
			t.Logf("10k hands: profiles %d bytes, matchups %d bytes (%d rows)", len(p), len(m), len(tl.Matchups.Rows))
			if len(p) > 80_000 || len(m) > 200_000 {
				t.Errorf("10k hands: profiles %d bytes (max 80 KB), matchups %d bytes (max 200 KB)", len(p), len(m))
			}
		}
	}
}

func TestRoundingLeavesNoMinusZero(t *testing.T) {
	for x, want := range map[float64]float64{-0.004: 0, 0.004: 0, -0.006: -0.01, 2.345678: 2.35, 0.125: 0.13, -0.125: -0.13} {
		if got := Round(x, 2); got != want || math.Signbit(got) != (want < 0) {
			t.Errorf("Round(%v, 2) = %v, want %v", x, got, want)
		}
	}
}

func TestAnEmptyTimelineSendsEveryField(t *testing.T) {
	_, tl := ComputeWithTimeline(nil)
	requireEveryField(t, tl)
}

func requireEveryField(t *testing.T, tl Timeline) {
	t.Helper()
	body, err := json.Marshal(tl)
	if err != nil {
		t.Fatal(err)
	}
	requireKeys(t, reflect.TypeFor[Timeline](), body, "")
}

func requireKeys(t *testing.T, typ reflect.Type, body json.RawMessage, at string) {
	t.Helper()
	var got map[string]json.RawMessage
	if err := json.Unmarshal(body, &got); err != nil {
		t.Fatalf("%s: %v", at, err)
	}
	for i := range typ.NumField() {
		f := typ.Field(i)
		name, _, _ := strings.Cut(f.Tag.Get("json"), ",")
		raw, ok := got[name]
		switch {
		case !ok:
			t.Errorf("%s%s is missing", at, name)
		case string(raw) == "null":
			t.Errorf("%s%s is null", at, name)
		case f.Type.Kind() == reflect.Struct && !f.Type.Implements(reflect.TypeFor[json.Marshaler]()):
			requireKeys(t, f.Type, raw, at+name+".")
		}
	}
	if len(got) != typ.NumField() {
		t.Errorf("%skeys %v, want one per field of %s", at, slices.Sorted(maps.Keys(got)), typ)
	}
}

func handsTogether(tl Timeline, a, b string, hand int) int {
	idx := map[string]int{}
	for i, name := range tl.Models {
		idx[name] = i
	}
	n := 0
	for i, row := range tl.Lineups {
		if slices.Contains(row[1:], idx[a]) && slices.Contains(row[1:], idx[b]) {
			n += rowHands(tl, i, hand)
		}
	}
	return n
}

func rowHands(tl Timeline, i, upTo int) int {
	table, from, to := tl.LineupTables[i], tl.Lineups[i][0], upTo
	for j := i + 1; j < len(tl.Lineups); j++ {
		if tl.LineupTables[j] == table {
			to = min(to, tl.Lineups[j][0]-1)
			break
		}
	}
	n := 0
	for h := from; h <= to; h++ {
		if tl.HandTables[h-1] == table {
			n++
		}
	}
	return n
}

func TestALineupRowIsWrittenOnlyWhenThatTablesSeatingChanges(t *testing.T) {
	hands := syntheticHands(300)
	for i := range hands {
		hands[i].TableKey = []string{"t-a", "t-b", "t-c"}[i%3]
	}
	_, tl := ComputeWithTimeline(hands)
	if len(tl.Lineups) != 3 || len(tl.HandTables) != 300 || !slices.Equal(tl.HandTables[:6], []int{0, 1, 2, 0, 1, 2}) {
		t.Errorf("%d lineups, hand tables %v", len(tl.Lineups), tl.HandTables[:min(12, len(tl.HandTables))])
	}
	for i := range tl.Lineups {
		if got := rowHands(tl, i, 300); got != 100 {
			t.Errorf("row %d covers %d hands, want 100", i, got)
		}
	}
}

func TestHandsAtNoTableCountInAllTablesAndInNoSingleOne(t *testing.T) {
	hands := syntheticHands(300)
	for i := range hands {
		hands[i].TableKey = []string{"t-b", "", "t-a"}[i%3]
	}
	s, tl := ComputeWithTimeline(hands)
	if len(tl.HandTables) != 300 || !slices.Equal(tl.HandTables[:6], []int{1, -1, 0, 1, -1, 0}) {
		t.Errorf("%d hand tables starting %v", len(tl.HandTables), tl.HandTables[:min(6, len(tl.HandTables))])
	}
	for i, table := range tl.LineupTables {
		if got := rowHands(tl, i, 300); got != 100 {
			t.Errorf("the lineup at table %d covers %d hands, want 100", table, got)
		}
	}
	a, b := s.Models[0].Name, s.Models[1].Name
	if got := handsTogether(tl, a, b, 300); got != 300 || s.Models[0].Vs[b].Hands != 300 {
		t.Errorf("all tables: %d hands together in the timeline, %d in the statistics, want 300", got, s.Models[0].Vs[b].Hands)
	}
	for _, tb := range s.Tables {
		if tb.Hands != 100 {
			t.Errorf("%s: %d hands, want 100", tb.Key, tb.Hands)
		}
	}
}

func TestHandTablesIndexMoreThan62Tables(t *testing.T) {
	first := syntheticHands(1)[0]
	hands, want := make([]history.HandRecord, 70), make([]int, 70)
	for i := range hands {
		hands[i], want[i] = first, i
		hands[i].HandID = fmt.Sprintf("table-%02d", i)
		hands[i].TableKey = fmt.Sprintf("t%02d", i)
	}
	if _, tl := ComputeWithTimeline(hands); !slices.Equal(tl.HandTables, want) {
		t.Errorf("hand tables %v, want 0 to 69", tl.HandTables)
	}
}

func TestTimelineLineupsFollowTheRotation(t *testing.T) {
	hands := syntheticHands(400)
	for i := range hands {
		if i%4 == 0 {
			out := (i / 4) % 9
			hands[i].Seats = slices.DeleteFunc(slices.Clone(hands[i].Seats), func(s history.SeatRecord) bool { return s.Seat == out })
		}
	}
	s, tl := ComputeWithTimeline(hands)
	if len(tl.Lineups) < 100 {
		t.Fatalf("%d lineups, want one per change (about 200)", len(tl.Lineups))
	}
	for _, m := range s.Models {
		if len(m.Vs) != 8 {
			t.Errorf("%s: %d opponents, want 8", m.Name, len(m.Vs))
		}
		for other, v := range m.Vs {
			if got := handsTogether(tl, m.Name, other, 400); got != v.Hands || v.Hands >= 400 || v.Hands < 300 {
				t.Errorf("%s with %s: lineups give %d, vs.hands %d (want equal, between 300 and 399)", m.Name, other, got, v.Hands)
			}
			direct := 0
			for _, h := range hands[:250] {
				in := func(name string) bool {
					return slices.ContainsFunc(h.Seats, func(s history.SeatRecord) bool { return s.Name == name })
				}
				if in(m.Name) && in(other) {
					direct++
				}
			}
			if got := handsTogether(tl, m.Name, other, 250); got != direct {
				t.Errorf("%s with %s at hand 250: lineups give %d, counted %d", m.Name, other, got, direct)
			}
		}
	}
}

func fastestOf3(hands []history.HandRecord) time.Duration {
	best := time.Hour
	for range 3 {
		t0 := time.Now()
		ComputeWithTimeline(hands)
		best = min(best, time.Since(t0))
	}
	return best
}

func TestTimelineComputesFast(t *testing.T) {
	small, large := fastestOf3(syntheticHands(2000)), fastestOf3(syntheticHands(10000))
	ratio := float64(large) / float64(small)
	t.Logf("2k hands in %v, 10k hands in %v (%.1fx)", small, large, ratio)
	if ratio > 12 {
		t.Errorf("10k hands took %.1fx as long as 2k (%v vs %v), want under 12x", ratio, large, small)
	}
}

func deref(p *float64) any {
	if p == nil {
		return nil
	}
	return *p
}
