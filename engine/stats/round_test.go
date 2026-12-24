package stats

import (
	"fmt"
	"maps"
	"reflect"
	"slices"
	"testing"

	"github.com/rizzwareengineer/no-LLMit/engine/history"
)

func eachFloat(v reflect.Value, at string, places int, visit func(at string, x float64, places int)) {
	switch v.Kind() {
	case reflect.Float64:
		visit(at, v.Float(), places)
	case reflect.Interface:
		eachFloat(v.Elem(), at, places, visit)
	case reflect.Pointer:
		if v.Type() == reflect.TypeFor[*float64]() {
			places = ratePlaces
		}
		eachFloat(v.Elem(), at, places, visit)
	case reflect.Array, reflect.Slice:
		curve := v.Type() == reflect.TypeFor[[][2]float64]()
		for i := range v.Len() {
			if curve && i < v.Len()-1 {
				eachFloat(v.Index(i), at+" before its end", curvePlaces, visit)
			} else if v.Type() == reflect.TypeFor[[]any]() {
				eachFloat(v.Index(i), fmt.Sprintf("%s[%d]", at, i), places, visit)
			} else {
				eachFloat(v.Index(i), at, places, visit)
			}
		}
	case reflect.Map:
		for _, key := range v.MapKeys() {
			eachFloat(v.MapIndex(key), at, places, visit)
		}
	case reflect.Struct:
		for i := range v.NumField() {
			if f := v.Type().Field(i); f.IsExported() {
				eachFloat(v.Field(i), at+"."+f.Name, places, visit)
			}
		}
	}
}

func TestNoNumberIsSentWithMoreDecimalsThanItsKindAllows(t *testing.T) {
	b := NewBuilder()
	for i, h := range generatedHands(t, 1100, 4) {
		h.Config.BigBlind = []int{10, 7}[i%2]
		h.Actions = slices.Clone(h.Actions)
		for k := range h.Actions {
			switch act := &h.Actions[k]; {
			case i%5 == 0:
				act.Status = history.StatusIllegal
			case i%3 == 0 && checkLegal(act):
				act.Applied.Type = "FOLD"
			}
		}
		b.Add(Project(h))
	}
	usesAllPlaces := map[string]bool{}
	for _, answer := range []any{b.Stats(), b.Timeline()} {
		eachFloat(reflect.ValueOf(answer), reflect.TypeOf(answer).Name(), exactPlaces, func(at string, x float64, places int) {
			if x != round(x, places) {
				t.Errorf("%s is sent as %v, which has more than %d decimals", at, x, places)
			}
			usesAllPlaces[at] = usesAllPlaces[at] || x != round(x, places-1)
		})
	}
	for at, uses := range usesAllPlaces {
		if !uses {
			t.Errorf("no hand here gives %s a number that has to be rounded, so this test can't tell whether it is", at)
		}
	}
	if len(usesAllPlaces) < 20 {
		t.Errorf("only %d kinds of numbers with decimals: %v", len(usesAllPlaces), slices.Collect(maps.Keys(usesAllPlaces)))
	}
}

func TestAModelsSentFiguresPrintTheTenthOfTheExactSum(t *testing.T) {
	const hands = 775
	for _, bbs := range []float64{8177.399999999999, 1152.7748032791285, -8177.399999999999} {
		want := fmt.Sprintf("%.1f", 100*(bbs/hands))
		total := make([]float64, hands)
		total[hands-1] = bbs
		b := NewBuilder()
		sent := b.result("", &acc{bbCum: total, aievCum: total, spread: running{n: hands}, pos: map[string]*posAcc{"BTN": {hands: hands, bbs: bbs}}})
		table := b.tableModels(&tableAccs{models: map[string]*tableAcc{"": {hands: hands, bbs: bbs}}})[0]
		end, aiev := sent.CumulativeBB[len(sent.CumulativeBB)-1], sent.CumulativeAIEVBB[len(sent.CumulativeAIEVBB)-1]
		for where, got := range map[string]float64{"bb/100": sent.BB100, "all-in EV bb/100": sent.AIEVBB100, "chart": end[1] / end[0] * 100, "all-in EV chart": aiev[1] / aiev[0] * 100,
			"by position": sent.ByPosition["BTN"].BB100, "per table": table.BB100, "interval low": sent.BB100CI[0], "interval high": sent.BB100CI[1]} {
			if fmt.Sprintf("%.1f", got) != want {
				t.Errorf("%v big blinds: %s prints %.1f, want %s", bbs, where, got, want)
			}
		}
	}
}
