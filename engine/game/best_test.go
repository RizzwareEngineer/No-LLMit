package game

import (
	"slices"
	"testing"
)

func TestTheBestAmongSeveral(t *testing.T) {
	cases := []struct {
		name        string
		ranks       []int
		among, want []int
	}{
		{"one winner", []int{3, 9, 5}, []int{0, 1, 2}, []int{1}},
		{"a tie of two", []int{9, 3, 9}, []int{0, 1, 2}, []int{0, 2}},
		{"a tie of all", []int{7, 7, 7}, []int{0, 1, 2}, []int{0, 1, 2}},
		{"one player", []int{3, 9, 5}, []int{2}, []int{2}},
		{"a better rank outside the group does not count", []int{3, 9, 5}, []int{0, 2}, []int{2}},
		{"nobody", []int{3, 9, 5}, nil, nil},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			if got := BestAmong(c.among, c.ranks, nil); !slices.Equal(got, c.want) {
				t.Errorf("best %v, want %v", got, c.want)
			}
			used := []int{8, 8, 8, 8}
			if got := BestAmong(c.among, c.ranks, used); !slices.Equal(got, c.want) {
				t.Errorf("best %v in a used list, want %v", got, c.want)
			}
		})
	}
}
