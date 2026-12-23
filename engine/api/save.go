package api

import (
	"context"
	"errors"
	"log"
	"time"

	"github.com/rizzwareengineer/no-LLMit/engine/store"
)

const (
	firstSaveWait = 2 * time.Second
	maxSaveWait   = 60 * time.Second
)

func waitOrStop(ctx context.Context, wait time.Duration) {
	select {
	case <-ctx.Done():
	case <-time.After(wait):
	}
}

func (t *Table) saveWithRetry(ctx context.Context, h store.Hand) {
	failed, skipped := false, false
	for wait := firstSaveWait; ; wait = min(wait*2, maxSaveWait) {
		lastTry := ctx.Err() != nil
		err := t.floor.saver.Save(&h)
		if errors.Is(err, store.ErrMockHand) {
			log.Printf("Hand %s: %v", h.Record.HandID, err)
			skipped = true
			break
		}
		if err == nil {
			break
		}
		if lastTry {
			log.Printf("!!! Hand %s: the last try to save it failed, the engine is stopping: %v", h.Record.HandID, err)
			return
		}
		log.Printf("!!! Saving hand %s failed, table paused, retrying within %s: %v", h.Record.HandID, wait, err)
		if !failed {
			failed = true
			t.setNotice(TableNoticePayload{Kind: NoticeSaving, Message: "The table is paused until the last hand is saved."})
		}
		t.waitToRetry(ctx, wait)
	}
	if failed {
		log.Printf("Hand %s saved, table resumed", h.Record.HandID)
		t.setNotice(TableNoticePayload{})
	}
	if t.floor.onSaved != nil && !skipped {
		t.floor.onSaved(h.Record)
	}
}
