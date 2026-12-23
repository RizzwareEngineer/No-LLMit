package stats

import (
	"fmt"
	"reflect"
	"testing"
)

func fillWithDecimals(v reflect.Value) {
	const decimals = 1234.56789012345678
	switch v.Kind() {
	case reflect.Float64:
		v.SetFloat(decimals)
	case reflect.Pointer:
		v.Set(reflect.New(v.Type().Elem()))
		fillWithDecimals(v.Elem())
	case reflect.Array:
		for i := range v.Len() {
			fillWithDecimals(v.Index(i))
		}
	case reflect.Slice:
		v.Set(reflect.MakeSlice(v.Type(), 3, 3))
		for i := range v.Len() {
			if v.Type() == reflect.TypeFor[[][2]float64]() {
				v.Index(i).Set(reflect.ValueOf([2]float64{float64(i), decimals}))
			} else {
				fillWithDecimals(v.Index(i))
			}
		}
	case reflect.Map:
		value := reflect.New(v.Type().Elem()).Elem()
		fillWithDecimals(value)
		v.Set(reflect.MakeMap(v.Type()))
		v.SetMapIndex(reflect.ValueOf("key"), value)
	case reflect.Struct:
		for i := range v.NumField() {
			if v.Type().Field(i).IsExported() {
				fillWithDecimals(v.Field(i))
			}
		}
	}
}

func eachFloat(v reflect.Value, at string, places int, visit func(at string, x float64, places int)) {
	switch v.Kind() {
	case reflect.Float64:
		visit(at, v.Float(), places)
	case reflect.Pointer:
		if v.Type() == reflect.TypeFor[*float64]() {
			places = 4
		}
		eachFloat(v.Elem(), at, places, visit)
	case reflect.Array, reflect.Slice:
		for i := range v.Len() {
			inner := places
			if v.Type() == reflect.TypeFor[[][2]float64]() && i < v.Len()-1 {
				inner = 2
			}
			eachFloat(v.Index(i), fmt.Sprintf("%s[%d]", at, i), inner, visit)
		}
	case reflect.Map:
		for _, key := range v.MapKeys() {
			eachFloat(v.MapIndex(key), at+"."+key.String(), places, visit)
		}
	case reflect.Struct:
		for i := range v.NumField() {
			if f := v.Type().Field(i); f.IsExported() {
				eachFloat(v.Field(i), at+"."+f.Name, places, visit)
			}
		}
	}
}

func TestEveryNumberWithDecimalsLeavesRounded(t *testing.T) {
	var raw Stats
	fillWithDecimals(reflect.ValueOf(&raw).Elem())
	floats := func(s Stats) map[string]float64 {
		out := map[string]float64{}
		eachFloat(reflect.ValueOf(s), "Stats", ExactPlaces, func(at string, x float64, _ int) { out[at] = x })
		return out
	}
	before := floats(raw)
	rounded := raw.Rounded()
	seen := 0
	eachFloat(reflect.ValueOf(rounded), "Stats", ExactPlaces, func(at string, x float64, places int) {
		seen++
		if want := Round(before[at], places); x != want {
			t.Errorf("%s = %v, want %v with %d decimals", at, x, want, places)
		}
	})
	if seen == 0 || seen != len(before) {
		t.Errorf("%d numbers went in, %d came out", len(before), seen)
	}
	if !reflect.DeepEqual(floats(raw), before) {
		t.Error("rounding changed the statistics it was given")
	}
}

func TestAModelsSentFiguresPrintTheTenthOfTheExactSum(t *testing.T) {
	for _, bbs := range []float64{8177.399999999999, 1152.7748032791285, -8177.399999999999} {
		exact := 100 * (bbs / 775)
		curve := [][2]float64{{0, 0}, {775, bbs}}
		s := Stats{Tables: []Table{{Models: []TableModel{{BB100: exact}}}}, Models: []Model{{Hands: 775, BB100: exact, AIEVBB100: exact, BB100CI: &[2]float64{exact, exact}, CumulativeBB: curve, CumulativeAIEVBB: curve,
			ByPosition: map[string]Position{"BTN": {BB100: exact}}}}}.Rounded()
		sent, table := s.Models[0], s.Tables[0]
		end, aiev := sent.CumulativeBB[1], sent.CumulativeAIEVBB[1]
		want := fmt.Sprintf("%.1f", exact)
		for where, got := range map[string]float64{"bb/100": sent.BB100, "all-in EV bb/100": sent.AIEVBB100, "chart": end[1] / end[0] * 100, "all-in EV chart": aiev[1] / aiev[0] * 100,
			"by position": sent.ByPosition["BTN"].BB100, "per table": table.Models[0].BB100, "interval low": sent.BB100CI[0], "interval high": sent.BB100CI[1]} {
			if fmt.Sprintf("%.1f", got) != want {
				t.Errorf("%v big blinds: %s prints %.1f, want %s", bbs, where, got, want)
			}
		}
	}
}
