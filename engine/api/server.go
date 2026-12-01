package api

import (
	"encoding/json"
	"fmt"
	"log"
	"net/http"
	"os"
	"strconv"
	"sync"
	"time"

	"github.com/rizzwareengineer/no-LLMit/engine/client"
)

type Server struct {
	tables []*Table

	usageMu  sync.Mutex
	usageAt  time.Time
	usageLLM json.RawMessage
}

func (s *Server) Start(port int) error {
	cfgs := tablesFromEnv()
	h := newHubFor(len(cfgs))
	stats := newStatsCache()
	stats.hub = h
	f, saver := newFloor(), newSaver()
	for i, cfg := range cfgs {
		s.tables = append(s.tables, NewTable(h, f, cfg, i, saver, stats.Add))
		log.Printf("Table %s: blinds %d/%d, starting stack %d", cfg.key(), cfg.SmallBlind, cfg.BigBlind, cfg.startingStack())
	}
	stats.tables = s.tables
	go func() {
		seated := lineup(saver)
		for i, t := range s.tables {
			t.seated = rotated(seated, i)
		}
		stats.seated = seated
		go stats.run()
		for _, t := range s.tables {
			go t.Run()
		}
	}()

	http.HandleFunc("/stream", s.handleCORS(h.handleStream))
	http.HandleFunc("/health", s.handleHealth)
	http.HandleFunc("/api/usage", s.handleCORS(s.handleUsage))
	http.HandleFunc("/api/stats", s.handleCORS(stats.handle))
	http.HandleFunc("/api/stats/timeline", s.handleCORS(stats.handleTimeline))
	http.HandleFunc("/api/waitlist", s.handleCORS(waitlistHandler(newWaitlist())))
	s.devRoutes(http.DefaultServeMux)

	addr := fmt.Sprintf(":%d", port)
	log.Printf("Starting server on %s", addr)
	srv := &http.Server{Addr: addr, ReadHeaderTimeout: 10 * time.Second, IdleTimeout: 120 * time.Second}
	return srv.ListenAndServe()
}

func (s *Server) handleCORS(next http.HandlerFunc) http.HandlerFunc {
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

func (s *Server) handleHealth(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(map[string]string{"status": "ok"})
}

func (s *Server) handleUsage(w http.ResponseWriter, r *http.Request) {
	out := map[string]interface{}{"table": s.tables[0].Usage()}
	if llm := s.llmUsage(); llm != nil {
		out["llm"] = llm
	}

	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(out)
}

var getLLMUsage = client.GetLLMUsage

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
	llm, err := getLLMUsage()
	if err != nil {
		log.Printf("Usage: %v", err)
	}
	s.usageMu.Lock()
	s.usageLLM = llm
	s.usageMu.Unlock()
	return llm
}

func (s *Server) devRoutes(mux *http.ServeMux) {
	if os.Getenv("DEV_CONTROLS") != "1" {
		return
	}
	log.Printf("DEV_CONTROLS=1: /dev/pace is open")
	mux.HandleFunc("/dev/pace", s.handleCORS(s.handlePace))
}

func (s *Server) handlePace(w http.ResponseWriter, r *http.Request) {
	if o := r.Header.Get("Origin"); o != "" && !isLocalOrigin(o) {
		http.Error(w, "forbidden", http.StatusForbidden)
		return
	}
	switch r.Method {
	case http.MethodGet:
	case http.MethodPost:
		p, err := strconv.ParseFloat(r.FormValue("pace"), 64)
		if err != nil || !(p >= 0.1 && p <= 2) {
			http.Error(w, "pace must be a number from 0.1 to 2", http.StatusBadRequest)
			return
		}
		s.tables[0].setPace(p)
		log.Printf("Pace set to %g", p)
	default:
		http.Error(w, "GET or POST", http.StatusMethodNotAllowed)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(map[string]float64{"pace": s.tables[0].Pace()})
}
