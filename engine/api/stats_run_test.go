package api

import (
	"errors"
	"testing"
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
	hands := statsHands(t)
	c := newTestCache(func() ([]history.HandRecord, error) { return hands[:1], nil })
	c.minGap = 400 * time.Millisecond
	go c.run(nil)
	waitFor(t, "the load", func() bool { _, n := calculations(t, c); return n == 1 })
	loaded := time.Now()
	c.Add(hands[1])
	time.Sleep(c.minGap / 8)
	c.Add(hands[2])
	time.Sleep(c.minGap / 8)
	if n, over := calculations(t, c); time.Since(loaded) < c.minGap/2 && (n != 1 || over != 1) {
		t.Errorf("within the gap: %d calculations, the last over %d hands; want the first over 1", n, over)
	}
	waitFor(t, "both hands", func() bool { _, n := calculations(t, c); return n == 3 })
	if waited := time.Since(loaded); waited < c.minGap*3/4 {
		t.Errorf("calculated again after %v, want %v between two calculations", waited, c.minGap)
	}
	time.Sleep(c.minGap * 3 / 2)
	if n, over := calculations(t, c); n != 2 || over != 3 {
		t.Errorf("%d calculations, the last over %d hands; want 2 over 3", n, over)
	}
	c.Add(hands[3])
	waitFor(t, "a hand after the gap", func() bool { _, n := calculations(t, c); return n == 4 })
}

func TestAFailedFirstLoadIsTriedAgainAndAHandThatCameInMeanwhileCountsOnce(t *testing.T) {
	hands := statsHands(t)
	failed, again := make(chan struct{}), make(chan struct{})
	loads := 0
	c := newTestCache(func() ([]history.HandRecord, error) {
		if loads++; loads == 1 {
			close(failed)
			return hands[:1], errors.New("database down")
		}
		<-again
		return hands[:3], nil
	})
	c.retryWait = time.Millisecond
	go c.run(nil)
	<-failed
	c.Add(hands[2])
	c.Add(hands[3])
	if n, _ := calculations(t, c); n != 0 {
		t.Errorf("%d calculations before a load worked", n)
	}
	close(again)
	waitFor(t, "the load", func() bool { n, _ := calculations(t, c); return n > 0 })
	time.Sleep(50 * time.Millisecond)
	if n, over := calculations(t, c); n != 1 || over != 4 {
		t.Errorf("%d calculations, the last over %d hands; want 1 over 4: three loaded, one of them also dealt meanwhile, and one only dealt", n, over)
	}
}

func TestAPollThatFailsLeavesTheMomentOfTheLastLoad(t *testing.T) {
	c := newTestCache(nil)
	c.saved = fakeLoader{new: func(time.Time, store.EachHand) error { return errors.New("database down") }}
	loaded := time.Now().Add(-time.Hour)
	if at := c.loadNew(loaded); !at.Equal(loaded) {
		t.Errorf("after a failed poll the next one reads from %v, want still from %v", at, loaded)
	}
}
