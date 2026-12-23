package api

import (
	"encoding/json"
	"fmt"
	"maps"
	"math"
	"math/rand/v2"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"reflect"
	"slices"
	"testing"

	"github.com/rizzwareengineer/no-LLMit/engine/client"
	"github.com/rizzwareengineer/no-LLMit/engine/game"
	"github.com/rizzwareengineer/no-LLMit/engine/history"
	"github.com/rizzwareengineer/no-LLMit/engine/stats"
	"github.com/rizzwareengineer/no-LLMit/engine/store"
)

func sidePotScript() []client.LLMDecisionResponse {
	return []client.LLMDecisionResponse{
		reply("RAISE", 30), reply("ALL_IN", 0), reply("CALL", 0), reply("CALL", 0),
		reply("RAISE", 200), reply("RAISE", 600), reply("FOLD", 0),
	}
}

func sidePotHand(t *testing.T) history.HandRecord {
	t.Helper()
	record, _ := playTable(t, abc, []int{2000, 100, 2000},
		[][]string{{"7c", "2d"}, {"As", "Ad"}, {"Kh", "Kd"}}, []string{"9s", "8h", "4c", "3d", "Jc"}, sidePotScript())
	return record
}

func TestASidePotWonWithoutAContestIsSavedWithItsOneEligibleSeat(t *testing.T) {
	record := sidePotHand(t)
	want := []history.PotRecord{
		{Amount: 300, EligibleSeats: []int{1, 0}, WinnerSeats: []int{1}},
		{Amount: 400, EligibleSeats: []int{0}, WinnerSeats: []int{0}},
	}
	if !reflect.DeepEqual(record.Result.Pots, want) {
		t.Errorf("result.pots %+v, want %+v: seat 0 collects the 400 side pot seat 2 folded out of", record.Result.Pots, want)
	}
	if want := []history.UncalledRecord{{Seat: 0, Amount: 400}}; !reflect.DeepEqual(record.Result.Uncalled, want) {
		t.Errorf("result.uncalled %+v, want %+v", record.Result.Uncalled, want)
	}
	if want := map[int]int{0: 100, 1: 200, 2: -300}; !reflect.DeepEqual(record.Result.Net, want) {
		t.Errorf("net %v, want %v", record.Result.Net, want)
	}
}

func TestAPotWonByFoldsHoldsOnlyTheCalledChipsAndTheRestIsUncalled(t *testing.T) {
	record, _ := playTable(t, abc, nil, nil, nil, []client.LLMDecisionResponse{
		reply("RAISE", 40), reply("CALL", 0), reply("CALL", 0),
		reply("RAISE", 40), reply("CALL", 0), reply("RAISE", 140), reply("FOLD", 0), reply("FOLD", 0),
	})
	if want := []history.PotRecord{{Amount: 240, EligibleSeats: []int{0}, WinnerSeats: []int{0}}}; !reflect.DeepEqual(record.Result.Pots, want) {
		t.Errorf("result.pots %+v, want %+v: three seats put in 80 each that seat 0 won", record.Result.Pots, want)
	}
	if want := []history.UncalledRecord{{Seat: 0, Amount: 100}}; !reflect.DeepEqual(record.Result.Uncalled, want) {
		t.Errorf("result.uncalled %+v, want %+v: nobody called the last 100 of seat 0's raise", record.Result.Uncalled, want)
	}
	if len(record.Result.Showdown) != 0 {
		t.Errorf("showdown %+v after a win by folds", record.Result.Showdown)
	}
}

func TestEveryWinnerOfASplitPotWithAnOddChipIsSavedPaidAndCountedAsAWinner(t *testing.T) {
	i := slices.IndexFunc(scriptedHands, func(s scriptedHand) bool {
		return s.name == "a_split_side_pot_with_an_odd_chip_after_a_timeout"
	})
	h := savedHandOf(t, scriptedHands[i]).Hand
	want := []history.PotRecord{
		{Amount: 16, EligibleSeats: []int{2, 0, 3}, WinnerSeats: []int{2}},
		{Amount: 13, EligibleSeats: []int{0, 3}, WinnerSeats: []int{3, 0}},
	}
	if !reflect.DeepEqual(h.Result.Pots, want) {
		t.Errorf("result.pots %+v, want %+v: seat 3 sits left of the button and takes the odd chip", h.Result.Pots, want)
	}
	if want := map[int]int{0: 6 - 10, 1: -5, 2: 16 - 4, 3: 7 - 10}; !maps.Equal(h.Result.Net, want) || !maps.Equal(netFromThePots(h), want) {
		t.Errorf("net %v and from the pots %v, want %v", h.Result.Net, netFromThePots(h), want)
	}
	for _, m := range stats.Compute([]history.HandRecord{h}).Models {
		if folded := m.Name == "B"; folded != (m.WSD == nil) || !folded && *m.WSD != 1 {
			t.Errorf("%s won at showdown %v, want 1 for each of the three winners and nothing for the folded B", m.Name, m.WSD)
		}
	}
}

func TestADealtSeatThatBreaksEvenIsSavedWithANetOfZero(t *testing.T) {
	record, _ := playTable(t, abc, nil, nil, nil, []client.LLMDecisionResponse{reply("FOLD", 0), reply("FOLD", 0)})
	if want := map[int]int{0: 0, 1: -5, 2: 5}; !maps.Equal(record.Result.Net, want) {
		t.Errorf("net %v, want %v", record.Result.Net, want)
	}
}

func TestAHandTheEngineRecordsIsReadByEveryReader(t *testing.T) {
	record, _ := playTable(t, abc, []int{2000, 100, 2000}, nil, nil, sidePotScript())
	if record.Schema != history.Schema {
		t.Fatalf("schema %d, want %d", record.Schema, history.Schema)
	}
	line, err := json.Marshal(record)
	if err != nil {
		t.Fatal(err)
	}
	read, err := history.ReadHand(line)
	if err != nil || !reflect.DeepEqual(read.Result, record.Result) {
		t.Fatalf("history read %+v, %v; want %+v", read.Result, err, record.Result)
	}
	if _, err := ReplayHand(read); err != nil {
		t.Errorf("the replay refuses it: %v", err)
	}
	dir := t.TempDir()
	if err := os.WriteFile(filepath.Join(dir, "hands.jsonl"), append(line, '\n'), 0o644); err != nil {
		t.Fatal(err)
	}
	loaded, err := loadedFrom(store.Open(store.Config{Dir: dir}).Loader)
	if err != nil || len(loaded) != 1 || !reflect.DeepEqual(loaded[0].Result, record.Result) {
		t.Errorf("the stats loader read %d hands, %v", len(loaded), err)
	}
	database := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		page := `[{"hand_id":"h","started_at":"2026-12-06T00:00:00Z","doc":` + string(line) + `}]`
		if r.URL.Query().Has("or") {
			page = `[]`
		}
		w.Write([]byte(page))
	}))
	defer database.Close()
	fromPage, err := loadedFrom(store.Open(store.Config{SupabaseURL: database.URL, SupabaseKey: "k"}).Loader)
	if err != nil || len(fromPage) != 1 {
		t.Errorf("the database page reader passed on %d hands, %v", len(fromPage), err)
	}
}

func loadedFrom(saved store.HandLoader) ([]history.HandRecord, error) {
	var out []history.HandRecord
	err := saved.LoadAll(func(h history.HandRecord) { out = append(out, h) })
	return out, err
}

const (
	chipCheckHands     = 1500
	chipCheckSeed      = 20261206
	chipCheckBigBlind  = 10
	chipCheckDepth     = 200
	chipCheckMinPerKey = 10
)

func chipCheckStack(rng *rand.Rand) int {
	switch r := rng.Float64(); {
	case r < 0.2:
		return 1 + rng.IntN(3*chipCheckBigBlind)
	case r < 0.6:
		return 5*chipCheckBigBlind + rng.IntN(55*chipCheckBigBlind)
	default:
		return 60*chipCheckBigBlind + rng.IntN(240*chipCheckBigBlind)
	}
}

func randomReply(rng *rand.Rand, legal []game.LLMValidAction) func() (*client.LLMDecisionResponse, error) {
	return func() (*client.LLMDecisionResponse, error) {
		weights := map[string]int{"FOLD": 15, "CHECK": 30, "CALL": 35, "RAISE": 18, "BET": 18, "ALL-IN": 14}
		total := 0
		for _, a := range legal {
			total += weights[a.Type]
		}
		pick := rng.IntN(total)
		var chosen game.LLMValidAction
		for _, a := range legal {
			if pick -= weights[a.Type]; pick < 0 {
				chosen = a
				break
			}
		}
		var r client.LLMDecisionResponse
		switch chosen.Type {
		case "RAISE", "BET":
			hi := chosen.Max
			if rng.IntN(3) > 0 {
				hi = min(chosen.Max, chosen.Min*3)
			}
			r = reply("RAISE", chosen.Min+rng.IntN(hi-chosen.Min+1))
		case "ALL-IN":
			r = reply("ALL_IN", chosen.Amount)
		default:
			r = reply(chosen.Type, 0)
		}
		return &r, nil
	}
}

func playRandomHand(t *testing.T, rng *rand.Rand, gs *game.GameState, rec *handRecorder) {
	t.Helper()
	for !gs.IsHandComplete() {
		if gs.NeedToAdvanceStreet() {
			gs.AdvanceStreet()
			continue
		}
		if !gs.IsWaitingForAction() {
			t.Fatalf("hand %d stalls on the %s", gs.HandNumber, gs.Street)
		}
		legal := buildLLMValidActions(gs)
		rec.beginDecision(gs, legal)
		turn := decideLLMTurn(gs, randomReply(rng, legal))
		*gs = *turn.next
		rec.endDecision(turn)
	}
}

type paidHand struct {
	pots     []history.PotRecord
	uncalled []history.UncalledRecord
	net      map[int]int
	put      int
}

func putInBySeat(h history.HandRecord) map[int]int {
	total, street := map[int]int{}, map[int]int{}
	for _, b := range h.Blinds {
		street[b.Seat] = b.Amount
	}
	on := "preflop"
	for _, a := range h.Actions {
		if a.Street != on {
			for seat, c := range street {
				total[seat] += c
			}
			street, on = map[int]int{}, a.Street
		}
		switch a.Applied.Type {
		case "CALL":
			street[a.Seat] += a.Applied.Amount
		case "BET", "RAISE", "ALL_IN":
			street[a.Seat] = a.Applied.Amount
		}
	}
	for seat, c := range street {
		total[seat] += c
	}
	return total
}

func payFromRecord(t *testing.T, h history.HandRecord) paidHand {
	t.Helper()
	put := putInBySeat(h)
	folded := map[int]bool{}
	for _, a := range h.Actions {
		if a.Applied.Type == "FOLD" {
			folded[a.Seat] = true
		}
	}
	var live []int
	seats := 0
	holes := map[int][]string{}
	for _, s := range h.Seats {
		seats = max(seats, s.Seat+1)
		holes[s.Seat] = s.HoleCards
		if !folded[s.Seat] {
			live = append(live, s.Seat)
		}
	}
	out := paidHand{net: map[int]int{}}
	for _, c := range put {
		out.put += c
	}

	byPut := slices.SortedFunc(maps.Keys(put), func(a, b int) int { return put[b] - put[a] })
	called := map[int]int{}
	for seat, c := range put {
		called[seat] = c
	}
	if len(byPut) > 1 && put[byPut[0]] > put[byPut[1]] {
		top := byPut[0]
		out.uncalled = []history.UncalledRecord{{Seat: top, Amount: put[top] - put[byPut[1]]}}
		called[top] = put[byPut[1]]
	}

	topLive := 0
	for _, s := range live {
		topLive = max(topLive, called[s])
	}
	for seat, c := range called {
		if c > topLive {
			t.Fatalf("%s: folded seat %d put in %d, more than any live seat's %d", h.HandID, seat, c, topLive)
		}
	}

	rank := map[int]int{}
	if len(live) > 1 {
		for _, s := range live {
			var cards []game.Card
			for _, c := range append(slices.Clone(holes[s]), h.Board...) {
				card, err := game.ParseCard(c)
				if err != nil {
					t.Fatal(err)
				}
				cards = append(cards, card)
			}
			rank[s] = game.HandRank(cards)
		}
	}
	leftOfButton := func(s int) int { return (s - h.ButtonSeat - 1 + seats) % seats }

	levels := map[int]bool{}
	for _, s := range live {
		levels[called[s]] = true
	}
	prev := 0
	won := map[int]int{}
	for _, level := range slices.Sorted(maps.Keys(levels)) {
		amount := 0
		var eligible []int
		for _, c := range called {
			amount += min(c, level) - min(c, prev)
		}
		for _, s := range live {
			if called[s] >= level {
				eligible = append(eligible, s)
			}
		}
		prev = level
		best := -1
		var winners []int
		for _, s := range eligible {
			switch {
			case rank[s] > best:
				best, winners = rank[s], []int{s}
			case rank[s] == best:
				winners = append(winners, s)
			}
		}
		slices.SortFunc(winners, func(a, b int) int { return leftOfButton(a) - leftOfButton(b) })
		slices.Sort(eligible)
		for i, s := range winners {
			share := amount / len(winners)
			if i < amount%len(winners) {
				share++
			}
			won[s] += share
		}
		out.pots = append(out.pots, history.PotRecord{Amount: amount, EligibleSeats: eligible, WinnerSeats: winners})
	}
	for _, u := range out.uncalled {
		won[u.Seat] += u.Amount
	}
	for _, s := range h.Seats {
		out.net[s.Seat] = won[s.Seat] - put[s.Seat]
	}
	return out
}

func withSortedEligibleSeats(pots []history.PotRecord) []history.PotRecord {
	out := make([]history.PotRecord, len(pots))
	for i, p := range pots {
		p.EligibleSeats = slices.Sorted(slices.Values(p.EligibleSeats))
		out[i] = p
	}
	return out
}

func netFromThePots(h history.HandRecord) map[int]int {
	net := map[int]int{}
	put := putInBySeat(h)
	for _, s := range h.Seats {
		net[s.Seat] = -put[s.Seat]
	}
	for _, p := range h.Result.Pots {
		for i, seat := range p.WinnerSeats {
			net[seat] += p.Amount / len(p.WinnerSeats)
			if i < p.Amount%len(p.WinnerSeats) {
				net[seat]++
			}
		}
	}
	for _, u := range h.Result.Uncalled {
		net[u.Seat] += u.Amount
	}
	return net
}

func checkPaidChips(t *testing.T, h history.HandRecord, seen map[string]int) {
	t.Helper()
	want := payFromRecord(t, h)
	inPots, oddChip := 0, false
	var eligible []int
	for i, p := range h.Result.Pots {
		inPots += p.Amount
		eligible = append(eligible, len(p.EligibleSeats))
		if len(p.WinnerSeats) == 0 {
			t.Fatalf("%s: nobody won pot %d", h.HandID, i+1)
		}
		oddChip = oddChip || p.Amount%len(p.WinnerSeats) != 0
		for _, winner := range p.WinnerSeats {
			if !slices.Contains(p.EligibleSeats, winner) {
				t.Errorf("%s: seat %d won pot %d it was not eligible for (%v)", h.HandID, winner, i+1, p.EligibleSeats)
			}
		}
	}
	if got := netFromThePots(h); !maps.Equal(got, h.Result.Net) {
		t.Errorf("%s: the shares of the pots %+v leave nets %v, the record says %v", h.HandID, h.Result.Pots, got, h.Result.Net)
	}
	for _, u := range h.Result.Uncalled {
		inPots += u.Amount
	}
	if inPots != want.put {
		t.Errorf("%s: pots and uncalled chips hold %d, the seats put in %d (pots %+v, uncalled %+v)", h.HandID, inPots, want.put, h.Result.Pots, h.Result.Uncalled)
	}
	net := 0
	for _, n := range h.Result.Net {
		net += n
	}
	allInEV := 0.0
	for _, ev := range h.AIEV {
		allInEV += ev
	}
	if len(h.AIEV) != len(h.Seats) || math.Abs(allInEV) > 1e-6 {
		t.Errorf("%s: all-in EV %v for %d seats adds up to %v", h.HandID, h.AIEV, len(h.Seats), allInEV)
	}
	if net != 0 {
		t.Errorf("%s: nets %v sum to %d", h.HandID, h.Result.Net, net)
	}
	if got, want := withSortedEligibleSeats(h.Result.Pots), withSortedEligibleSeats(want.pots); !reflect.DeepEqual(got, want) {
		t.Errorf("%s: pots %+v, from the actions %+v", h.HandID, got, want)
	}
	if !slices.Equal(h.Result.Uncalled, want.uncalled) {
		t.Errorf("%s: uncalled %+v, from the actions %+v", h.HandID, h.Result.Uncalled, want.uncalled)
	}
	if !reflect.DeepEqual(h.Result.Net, want.net) {
		t.Errorf("%s: nets %v, from the actions %v", h.HandID, h.Result.Net, want.net)
	}

	seen["hands"]++
	if len(eligible) > 1 {
		seen["side pot"]++
	}
	if slices.Max(eligible) > 1 && slices.Min(eligible) == 1 {
		seen["uncontested side pot"]++
	}
	if len(h.Result.Uncalled) > 0 {
		seen["uncalled bet"]++
	}
	if oddChip {
		seen["odd chip"]++
	}
}

func TestEverySavedHandPaysOutExactlyTheChipsPutIn(t *testing.T) {
	t.Parallel()
	rng := rand.New(rand.NewPCG(chipCheckSeed, 1))
	seen := map[string]int{}
	for table := 0; seen["hands"] < chipCheckHands; table++ {
		names := make([]string, 2+rng.IntN(8))
		for i := range names {
			names[i] = fmt.Sprintf("P%d", i)
		}
		gs := game.NewGame(game.GameConfig{PlayerNames: names, StartingStack: chipCheckDepth * chipCheckBigBlind,
			Stakes: game.Stakes{SmallBlind: chipCheckBigBlind / 2, BigBlind: chipCheckBigBlind}, Seed: rng.Int64()})
		for range 20 {
			for i := range gs.Players {
				if rng.IntN(2) == 0 {
					gs.Players[i].Stack = chipCheckStack(rng)
				}
			}
			gs.RebuyBrokePlayers(chipCheckDepth * chipCheckBigBlind)
			if err := gs.StartHand(); err != nil {
				t.Fatal(err)
			}
			rec := newHandRecorder(gs, fmt.Sprintf("tbl_chips%03d", table), "", nil)
			playRandomHand(t, rng, gs, rec)
			record, _ := rec.finish(gs)
			checkPaidChips(t, record, seen)
			if t.Failed() {
				t.FailNow()
			}
		}
	}
	t.Logf("hands %d, with a side pot %d, with an uncontested side pot %d, with an uncalled bet %d, with an odd chip %d",
		seen["hands"], seen["side pot"], seen["uncontested side pot"], seen["uncalled bet"], seen["odd chip"])
	for _, need := range []string{"side pot", "uncontested side pot", "uncalled bet", "odd chip"} {
		if seen[need] < chipCheckMinPerKey {
			t.Errorf("%d hands with: %s, want at least %d", seen[need], need, chipCheckMinPerKey)
		}
	}
}
