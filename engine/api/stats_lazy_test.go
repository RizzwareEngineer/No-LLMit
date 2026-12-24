package api

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"sync"
	"testing"
	"time"

	"github.com/rizzwareengineer/no-LLMit/engine/stats"
)

type interruptedWriter struct {
	*httptest.ResponseRecorder
	once      sync.Once
	interrupt func()
}

func (w *interruptedWriter) Header() http.Header {
	w.once.Do(w.interrupt)
	return w.ResponseRecorder.Header()
}

func timelineHands(t *testing.T, w *httptest.ResponseRecorder) int {
	t.Helper()
	var tl stats.Timeline
	if err := json.Unmarshal(gunzip(w), &tl); err != nil {
		t.Fatal(err)
	}
	return tl.Hands
}

func TestATimelineBodyAndItsTagDescribeTheSameHandsWhenAHandArrivesBetweenThem(t *testing.T) {
	hands := mixedHands(t, 41)
	c := scaleCache(hands[:40])
	tagNow := func() string {
		return serveTimeline(c, map[string]string{"If-None-Match": "*"}).Header().Get("ETag")
	}
	tagOf := map[int]string{40: tagNow()}
	w := &interruptedWriter{ResponseRecorder: httptest.NewRecorder(), interrupt: func() {
		h := hands[40]
		h.StartedAt = h.StartedAt.Add(time.Hour)
		c.add(h)
		c.recompute()
		tagOf[41] = tagNow()
	}}
	c.handleTimeline(w, httptest.NewRequest("GET", "/api/stats/timeline", nil))
	n, tag := timelineHands(t, w.ResponseRecorder), w.ResponseRecorder.Header().Get("ETag")
	if tagOf[40] == tagOf[41] || tagOf[n] != tag {
		t.Errorf("a body of %d hands under tag %s; the tags by hands are %v", n, tag, tagOf)
	}
	if again := serveTimeline(c, nil); timelineHands(t, again) != 41 || again.Header().Get("ETag") != tagOf[41] {
		t.Errorf("the next request got tag %s, want the 41 hands under %s", again.Header().Get("ETag"), tagOf[41])
	}
}

func TestConcurrentTimelineRequestsGetTheHandsTheirTagStandsFor(t *testing.T) {
	hands := mixedHands(t, 200)
	c := scaleCache(hands[:150])
	tagNow := func() string { return serveTimeline(c, map[string]string{"If-None-Match": "*"}).Header().Get("ETag") }
	handsOf := map[string]int{tagNow(): 150}
	type answer struct {
		code int
		tag  string
		body *httptest.ResponseRecorder
	}
	answers := make(chan answer, 400)
	var wg sync.WaitGroup
	for range 20 {
		wg.Add(1)
		go func() {
			defer wg.Done()
			for range 20 {
				w := serveTimeline(c, nil)
				answers <- answer{w.Code, w.Header().Get("ETag"), w}
			}
		}()
	}
	for i, h := range hands[150:] {
		h.StartedAt = h.StartedAt.Add(time.Hour)
		c.add(h)
		c.recompute()
		handsOf[tagNow()] = 151 + i
	}
	wg.Wait()
	close(answers)
	for a := range answers {
		if n := timelineHands(t, a.body); a.code != http.StatusOK || n == 0 || n != handsOf[a.tag] {
			t.Errorf("%d, %d hands under tag %s, which stands for %d", a.code, n, a.tag, handsOf[a.tag])
		}
	}
	if code, tl := c.getTimeline(); code != http.StatusOK || tl.Hands != len(hands) {
		t.Errorf("after the last hand: %d, %d hands, want %d", code, tl.Hands, len(hands))
	}
}

func TestATimelineAskedForWhileAHandIsCountedIsBuiltAfterItUnderItsTag(t *testing.T) {
	hands := mixedHands(t, 41)
	c := scaleCache(hands[:40])
	c.mu.Lock()
	timeline, built := c.timeline, make(chan timelineBody)
	go func() { built <- timeline() }()
	c.builder.Add(stats.Project(hands[40]))
	c.gen++
	tag := statsTag(c.gen)
	c.mu.Unlock()
	body := <-built
	var tl stats.Timeline
	if err := json.Unmarshal(body.json, &tl); err != nil {
		t.Fatal(err)
	}
	if tl.Hands != 41 || body.tag != tag {
		t.Errorf("a timeline of %d hands under tag %s, want the 41 hands under %s", tl.Hands, body.tag, tag)
	}
}
