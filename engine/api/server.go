package api

import (
	"context"
	"encoding/json"
	"fmt"
	"log"
	"net"
	"net/http"
	"sync"
	"time"

	"github.com/rizzwareengineer/no-LLMit/engine/store"
)

type Server struct {
	models modelService
	saved  store.Store
	tables []*Table

	usageMu  sync.Mutex
	usageAt  time.Time
	usageLLM json.RawMessage
}

func NewServer(models modelService, saved store.Store) *Server {
	return &Server{models: models, saved: saved}
}

const httpShutdownTimeout = 5 * time.Second

func (s *Server) Start(ctx context.Context, c Config) error {
	h := newHub()
	stats := newStatsCache(s.saved)
	stats.hub = h
	f := newFloor(c)
	for i, cfg := range c.Tables {
		s.tables = append(s.tables, NewTable(h, f, cfg, i, s.models, s.saved, stats.Add))
		log.Printf("Table %s: blinds %d/%d, starting stack %d, off %t", cfg.key(), cfg.SmallBlind, cfg.BigBlind, cfg.startingStack(), cfg.Off)
	}
	stats.tables = s.tables
	go func() {
		seated, budget := lineup(s.models)
		f.turnBudget = budget
		for _, t := range s.tables {
			t.seatLineup(seated)
		}
		stats.seated = seated
		go stats.run()
		for _, t := range s.tables {
			go t.Run(ctx)
		}
	}()

	addr := fmt.Sprintf(":%d", c.Port)
	log.Printf("Starting server on %s", addr)
	srv := &http.Server{
		Addr:              addr,
		Handler:           s.routes(h, stats, c),
		BaseContext:       func(net.Listener) context.Context { return ctx },
		ReadHeaderTimeout: 10 * time.Second,
		IdleTimeout:       120 * time.Second,
	}
	served := make(chan error, 1)
	go func() { served <- srv.ListenAndServe() }()
	select {
	case err := <-served:
		return err
	case <-ctx.Done():
	}

	log.Printf("Stopping: no new hands are dealt; waiting for hand saves in progress")
	stopCtx, cancel := context.WithTimeout(context.Background(), httpShutdownTimeout)
	defer cancel()
	if err := srv.Shutdown(stopCtx); err != nil {
		log.Printf("HTTP shutdown: %v", err)
	}
	f.waitForSaves()
	log.Printf("Stopped")
	return nil
}

func handleCORS(next http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Access-Control-Allow-Origin", "*")
		w.Header().Set("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
		w.Header().Set("Access-Control-Allow-Headers", "Content-Type")

		if r.Method == "OPTIONS" {
			w.WriteHeader(http.StatusOK)
			return
		}

		next(w, r)
	}
}

func handleHealth(w http.ResponseWriter, r *http.Request) {
	writeJSON(w, http.StatusOK, map[string]string{"status": "ok"})
}

type usagePayload struct {
	LLM    json.RawMessage       `json:"llm,omitempty"`
	Table  TableUsage            `json:"table"`
	Tables map[string]TableCalls `json:"tables"`
}

func (s *Server) routes(h *hub, stats *statsCache, c Config) *http.ServeMux {
	mux := http.NewServeMux()
	mux.HandleFunc("/live", handleCORS(h.handleStream))
	mux.HandleFunc("/health", handleHealth)
	mux.HandleFunc("/api/usage", handleCORS(s.handleUsage))
	mux.HandleFunc("/api/stats/timeline", handleCORS(stats.handleTimeline))
	mux.HandleFunc("/api/waitlist", handleCORS(newWaitlist(s.saved, c.WaitlistDailyMax, c.SiteURL).ServeHTTP))
	return mux
}

func (s *Server) handleUsage(w http.ResponseWriter, r *http.Request) {
	calls := make(map[string]TableCalls, len(s.tables))
	for _, t := range s.tables {
		calls[t.cfg.key()] = t.Calls()
	}
	writeJSON(w, http.StatusOK, usagePayload{Table: s.tables[0].Usage(), Tables: calls, LLM: s.llmUsage()})
}

func (s *Server) llmUsage() json.RawMessage {
	s.usageMu.Lock()
	last, stale := s.usageLLM, time.Since(s.usageAt) >= time.Minute
	if stale {
		s.usageAt = time.Now()
	}
	s.usageMu.Unlock()
	if !stale {
		return last
	}
	llm, err := s.models.Usage()
	if err != nil {
		log.Printf("Usage: %v", err)
	}
	s.usageMu.Lock()
	s.usageLLM = llm
	s.usageMu.Unlock()
	return llm
}
