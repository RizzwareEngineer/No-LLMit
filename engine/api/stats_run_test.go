package api

import (
	"context"
	"errors"
	"runtime"
	"testing"
	"testing/synctest"
	"time"

	"github.com/rizzwareengineer/no-LLMit/engine/history"
	"github.com/rizzwareengineer/no-LLMit/engine/store"
)

func calculations(t *testing.T, c *statsCache) (n uint64, hands int) {
	t.Helper()
	_, s := fullStats(t, c)
	c.mu.Lock()
	defer c.mu.Unlock()
	return c.gen, s.Scope.Hands
}

func TestTwoHandsWithinTheGapGiveOneCalculation(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		hands := statsHands(t)
		c := newTestCache(func() ([]history.HandRecord, error) { return hands[:1], nil })
		go c.run(t.Context(), nil)
		want := func(when string, calculated uint64, hands int) {
			t.Helper()
			synctest.Wait()
			if n, over := calculations(t, c); n != calculated || over != hands {
				t.Errorf("%s: %d calculations, the last over %d hands; want %d over %d", when, n, over, calculated, hands)
			}
		}
		want("after the load", 1, 1)
		c.Add(hands[1])
		time.Sleep(statsMinGap / 8)
		c.Add(hands[2])
		time.Sleep(statsMinGap*7/8 - 1)
		want("at the end of the gap", 1, 1)
		time.Sleep(time.Nanosecond)
		want("after the gap", 2, 3)
		time.Sleep(statsMinGap * 3 / 2)
		want("after a gap without a hand", 2, 3)
		c.Add(hands[3])
		want("with a hand after the gap", 3, 4)
	})
}

func TestAFailedFirstLoadIsTriedAgainAndAHandThatCameInMeanwhileCountsOnce(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		hands := statsHands(t)
		loads := 0
		c := newTestCache(func() ([]history.HandRecord, error) {
			if loads++; loads == 1 {
				return hands[:1], errors.New("database down")
			}
			return hands[:3], nil
		})
		go c.run(t.Context(), nil)
		synctest.Wait()
		c.Add(hands[2])
		c.Add(hands[3])
		time.Sleep(statsRetryEvery - 1)
		if n, _ := calculations(t, c); n != 0 {
			t.Errorf("%d calculations before a load worked", n)
		}
		time.Sleep(1 + 2*statsMinGap)
		synctest.Wait()
		if n, over := calculations(t, c); n != 1 || over != 4 {
			t.Errorf("%d calculations, the last over %d hands; want 1 over 4: three loaded, one of them also dealt meanwhile, and one only dealt", n, over)
		}
	})
}

func TestAPollThatFailsLeavesTheMomentOfTheLastLoad(t *testing.T) {
	c := newTestCache(nil)
	c.saved = fakeLoader{new: func(time.Time, store.EachHand) error { return errors.New("database down") }}
	loaded := time.Now().Add(-time.Hour)
	if at := c.loadNew(loaded); !at.Equal(loaded) {
		t.Errorf("after a failed poll the next one reads from %v, want still from %v", at, loaded)
	}
}

func TestTheStopSignalEndsEveryWaitAtOnce(t *testing.T) {
	for _, c := range []struct {
		name  string
		load  error
		after time.Duration
	}{
		{"before the next try to load", errors.New("database down"), statsRetryEvery / 2},
		{"in the gap after a calculation", nil, statsMinGap / 2},
		{"while no hand comes in", nil, statsMinGap * 2},
	} {
		t.Run(c.name, func(t *testing.T) {
			synctest.Test(t, func(t *testing.T) {
				ctx, stop := context.WithCancel(t.Context())
				cache := newTestCache(func() ([]history.HandRecord, error) { return nil, c.load })
				done := make(chan struct{})
				go func() { cache.run(ctx, nil); close(done) }()
				time.Sleep(c.after)
				stopped := time.Now()
				stop()
				<-done
				if waited := time.Since(stopped); waited != 0 {
					t.Errorf("ended %v after the stop signal", waited)
				}
			})
		})
	}
}

func TestACalculationInProgressAtTheStopSignalIsSentWhole(t *testing.T) {
	hands := statsHands(t)
	c := newTestCache(func() ([]history.HandRecord, error) { return hands, nil })
	ctx, stop := context.WithCancel(t.Context())
	c.hub.mu.Lock()
	done := make(chan struct{})
	go func() { c.run(ctx, nil); close(done) }()
	for calculated := false; !calculated; runtime.Gosched() {
		c.mu.Lock()
		calculated = c.gen == 1
		c.mu.Unlock()
	}
	stop()
	c.hub.mu.Unlock()
	<-done
	requireOneState(t, c, "after the stop", len(hands))
}
