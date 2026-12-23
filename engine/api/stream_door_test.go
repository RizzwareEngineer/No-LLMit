package api

import (
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestTheDoorCountsAViewerInAndOut(t *testing.T) {
	enter := func(h *hub, addr string) (func(), int) {
		r := httptest.NewRequest("GET", "/api/stream", nil)
		r.Header.Set("X-Real-IP", addr)
		w := httptest.NewRecorder()
		leave, ok := h.letIn(w, r)
		if ok != (leave != nil) {
			t.Fatalf("let in %v, a way out %v", ok, leave != nil)
		}
		return leave, w.Code
	}

	h := newHub()
	var leaves []func()
	for range maxStreamsPerAddr {
		leave, _ := enter(h, "192.0.2.1")
		leaves = append(leaves, leave)
	}
	if _, code := enter(h, "192.0.2.1"); code != http.StatusTooManyRequests || h.open.Load() != maxStreamsPerAddr {
		t.Errorf("one viewer over the limit of an address: status %d, %d open", code, h.open.Load())
	}
	leaves[0]()
	again, code := enter(h, "192.0.2.1")
	if again == nil {
		t.Fatalf("a viewer after one left: status %d", code)
	}
	for _, leave := range append(leaves[1:], again) {
		leave()
	}

	h.open.Store(maxStreams)
	if _, code := enter(h, "192.0.2.2"); code != http.StatusServiceUnavailable || h.open.Load() != maxStreams {
		t.Errorf("one viewer over the limit in all: status %d, %d open", code, h.open.Load())
	}
	if len(h.addrs) != 0 {
		t.Errorf("addresses still counted: %v", h.addrs)
	}
}
