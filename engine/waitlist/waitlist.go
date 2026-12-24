package waitlist

import (
	"encoding/json"
	"log"
	"mime"
	"net/http"
	"net/mail"
	"net/url"
	"strings"
	"sync"
	"time"

	"github.com/rizzwareengineer/no-LLMit/engine/store"
)

const (
	triesPerAddress = 5
	maxAddresses    = 10000
	longestBodyWait = 5 * time.Second
)

type waitlist struct {
	rows     store.Waitlist
	limit    *limiter
	site     string
	bodyWait time.Duration
}

func New(rows store.Waitlist, dailyMax int, site string) http.Handler {
	return &waitlist{rows: rows, limit: newLimiter(dailyMax), site: site, bodyWait: longestBodyWait}
}

func (l *waitlist) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	status, answer := l.answer(w, r)
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	json.NewEncoder(w).Encode(answer)
}

func (l *waitlist) answer(w http.ResponseWriter, r *http.Request) (int, map[string]any) {
	status := http.StatusOK
	switch r.Method {
	case http.MethodGet:
	case http.MethodPost:
		if refusal, why := l.signUp(w, r); why != "" {
			return refusal, map[string]any{"error": why}
		}
		status = http.StatusCreated
	default:
		w.Header().Set("Allow", "GET, POST")
		return http.StatusMethodNotAllowed, map[string]any{"error": "method not allowed"}
	}
	n, err := l.rows.Count()
	switch {
	case err == nil:
		return status, map[string]any{"count": n}
	case r.Method == http.MethodGet:
		log.Printf("Waitlist: %v", err)
		return http.StatusServiceUnavailable, map[string]any{"error": "unavailable"}
	}
	log.Printf("Waitlist: stored, but %v", err)
	return status, map[string]any{}
}

func (l *waitlist) signUp(w http.ResponseWriter, r *http.Request) (refusal int, why string) {
	if ct, _, _ := mime.ParseMediaType(r.Header.Get("Content-Type")); ct != "application/json" {
		return http.StatusUnsupportedMediaType, "send application/json"
	}
	if o := r.Header.Get("Origin"); o != "" && o != l.site && !isLocalOrigin(o) {
		return http.StatusForbidden, "forbidden"
	}
	var in struct {
		Email string `json:"email"`
	}
	http.NewResponseController(w).SetReadDeadline(time.Now().Add(l.bodyWait))
	decoded := json.NewDecoder(http.MaxBytesReader(w, r.Body, 1024)).Decode(&in) == nil
	if !l.limit.allow(r.RemoteAddr, time.Now()) {
		return http.StatusTooManyRequests, "too many requests"
	}
	email, ok := cleanEmail(in.Email)
	if !decoded || !ok {
		l.limit.release()
		return http.StatusBadRequest, "invalid email"
	}
	added, err := l.rows.Add(email)
	if !added {
		l.limit.release()
	}
	if err != nil {
		log.Printf("Waitlist: %v", err)
		return http.StatusServiceUnavailable, "unavailable"
	}
	return 0, ""
}

func isLocalOrigin(o string) bool {
	u, err := url.Parse(o)
	return err == nil && u.Scheme == "http" && (u.Hostname() == "localhost" || u.Hostname() == "127.0.0.1")
}

type limiter struct {
	mu       sync.Mutex
	tries    map[string]*sender
	dailyMax int
	day      string
	rows     int
}

type sender struct {
	since time.Time
	n     int
}

func newLimiter(dailyMax int) *limiter {
	return &limiter{tries: map[string]*sender{}, dailyMax: dailyMax}
}

func (l *limiter) allow(addr string, now time.Time) bool {
	l.mu.Lock()
	defer l.mu.Unlock()
	if day := now.UTC().Format(time.DateOnly); day != l.day {
		l.day, l.rows = day, 0
	}
	if l.rows >= l.dailyMax {
		return false
	}
	if addr != "" {
		if len(l.tries) >= maxAddresses {
			for a, t := range l.tries {
				if now.Sub(t.since) >= time.Hour {
					delete(l.tries, a)
				}
			}
			if len(l.tries) >= maxAddresses {
				clear(l.tries)
			}
		}
		t := l.tries[addr]
		if t == nil || now.Sub(t.since) >= time.Hour {
			t = &sender{since: now}
			l.tries[addr] = t
		}
		if t.n++; t.n > triesPerAddress {
			return false
		}
	}
	l.rows++
	return true
}

func (l *limiter) release() {
	l.mu.Lock()
	if l.rows > 0 {
		l.rows--
	}
	l.mu.Unlock()
}

func cleanEmail(s string) (string, bool) {
	s = strings.ToLower(strings.TrimSpace(s))
	if s == "" || len(s) > 254 || strings.IndexByte("=+-", s[0]) >= 0 {
		return s, false
	}
	for i := 0; i < len(s); i++ {
		if s[i] <= ' ' || s[i] > '~' {
			return s, false
		}
	}
	parsed, err := mail.ParseAddress(s)
	at := strings.LastIndex(s, "@")
	return s, err == nil && parsed.Address == s && parsed.Name == "" && at > 0 && isHostName(s[at+1:])
}

func isHostName(h string) bool {
	labels := strings.Split(h, ".")
	if len(labels) < 2 {
		return false
	}
	for _, l := range labels {
		if l == "" || len(l) > 63 || l[0] == '-' || l[len(l)-1] == '-' {
			return false
		}
		for i := 0; i < len(l); i++ {
			if c := l[i]; !(c >= 'a' && c <= 'z' || c >= '0' && c <= '9' || c == '-') {
				return false
			}
		}
	}
	return strings.ContainsAny(labels[len(labels)-1], "abcdefghijklmnopqrstuvwxyz")
}
