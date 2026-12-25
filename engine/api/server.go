package api

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"log"
	"net"
	"net/http"
	"net/netip"
	"strings"
	"sync"
	"time"

	"github.com/rizzwareengineer/no-LLMit/engine/store"
	"github.com/rizzwareengineer/no-LLMit/engine/waitlist"
)

type Server struct {
	port     int
	floor    *floor
	stats    *statsCache
	tables   []*Table
	waitlist http.Handler

	usageMu  sync.Mutex
	usageAt  time.Time
	usageLLM json.RawMessage
}

func NewServer(c Config, models modelService, saved store.Store) *Server {
	f := newFloor(c, models, saved.Saver)
	s := &Server{
		port:     c.Port,
		floor:    f,
		stats:    newStatsCache(f.hub, saved.Loader, c.Tables),
		waitlist: waitlist.New(saved.Waitlist, c.WaitlistDailyMax, c.SiteURL),
	}
	f.onSaved = s.stats.Add
	for i, cfg := range c.Tables {
		s.tables = append(s.tables, NewTable(f, cfg, i))
		log.Printf("Table %s: blinds %d/%d, starting stack %d, off %t", cfg.key(), cfg.SmallBlind, cfg.BigBlind, cfg.startingStack(), cfg.Off)
	}
	return s
}

const httpShutdownTimeout = 5 * time.Second

func (s *Server) Start(ctx context.Context) error {
	go s.play(ctx)

	addr := fmt.Sprintf(":%d", s.port)
	log.Printf("Starting server on %s", addr)
	srv := &http.Server{
		Addr:              addr,
		Handler:           s.routes(),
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
	s.floor.stopSaves()
	log.Printf("Stopped")
	return nil
}

func (s *Server) play(ctx context.Context) {
	s.floor.lineup = lineup(s.floor.models)
	seated := s.floor.lineup.Seated
	for _, t := range s.tables {
		t.seatLineup(seated)
	}
	go s.stats.run(ctx, seated)
	if !s.floor.restoreCalls(ctx, s.stats.saved) {
		return
	}
	for _, t := range s.tables {
		go t.Run(ctx)
	}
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
	w.Header().Set("Content-Type", "application/json")
	io.WriteString(w, `{"status":"ok"}`+"\n")
}

type usagePayload struct {
	LLM    json.RawMessage       `json:"llm,omitempty"`
	Table  TableUsage            `json:"table"`
	Tables map[string]TableCalls `json:"tables"`
}

func fromVisitor(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		r.RemoteAddr = strings.TrimSpace(r.Header.Get("X-Real-IP"))
		if ip, err := netip.ParseAddr(r.RemoteAddr); err == nil && ip.Is6() && !ip.Is4In6() {
			r.RemoteAddr = netip.PrefixFrom(ip, 64).Masked().String()
		}
		next.ServeHTTP(w, r)
	})
}

func (s *Server) routes() http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("/live", handleCORS(s.floor.hub.handleStream))
	mux.HandleFunc("/health", handleHealth)
	mux.HandleFunc("/api/usage", handleCORS(s.handleUsage))
	mux.HandleFunc("/api/stats/timeline", handleCORS(s.stats.handleTimeline))
	mux.HandleFunc("/api/waitlist", handleCORS(s.waitlist.ServeHTTP))
	return fromVisitor(mux)
}

func (s *Server) handleUsage(w http.ResponseWriter, r *http.Request) {
	calls := make(map[string]TableCalls, len(s.tables))
	for _, t := range s.tables {
		calls[t.cfg.key()] = t.Calls()
	}
	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(usagePayload{Table: s.floor.usage(time.Now()), Tables: calls, LLM: s.llmUsage()})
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
	llm, err := s.floor.models.Usage()
	if err != nil {
		log.Printf("Usage: %v", err)
	}
	s.usageMu.Lock()
	s.usageLLM = llm
	s.usageMu.Unlock()
	return llm
}
