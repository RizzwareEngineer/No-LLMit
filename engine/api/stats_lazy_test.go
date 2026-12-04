package api

import (
	"net/http"
	"sync"
	"testing"
	"time"
)

func TestConcurrentFirstRequestsForOneTableAllGetItsStats(t *testing.T) {
	hands := mixedHands(t, 200)
	c := scaleCache(hands[:150])
	for _, h := range hands[150:] {
		h.StartedAt = h.StartedAt.Add(time.Hour)
		c.add(h)
		c.recompute()
	}
	key := defaultTables[1].key()
	var wg sync.WaitGroup
	for range 20 {
		wg.Add(1)
		go func() {
			defer wg.Done()
			if code, s := c.get("/api/stats?table=" + key); code != http.StatusOK {
				t.Errorf("%d, scope %+v", code, s.Scope)
			}
			if code, tl := c.getTimeline("/api/stats/timeline?table=" + key); code != http.StatusOK || tl.Hands == 0 {
				t.Errorf("timeline %d, %d hands", code, tl.Hands)
			}
		}()
	}
	wg.Wait()
}
