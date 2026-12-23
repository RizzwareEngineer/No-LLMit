package api

import (
	"encoding/json"
	"log"
	"mime"
	"net/http"
	"net/mail"
	"net/netip"
	"net/url"
	"strings"
	"sync"
	"time"

	"github.com/rizzwareengineer/no-LLMit/engine/store"
)

const (
	waitlistPerAddress   = 5
	waitlistMaxAddresses = 10000
	waitlistBodyWait     = 5 * time.Second
)

type waitlist struct {
	rows     store.Waitlist
	limit    *waitlistLimiter
	site     string
	bodyWait time.Duration
}

func newWaitlist(rows store.Waitlist, dailyMax int, site string) *waitlist {
	return &waitlist{rows: rows, limit: newWaitlistLimiter(dailyMax), site: site, bodyWait: waitlistBodyWait}
}

func (l *waitlist) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	status, out := http.StatusOK, map[string]any{}
	switch r.Method {
	case http.MethodGet:
	case http.MethodPost:
		if l.post(w, r) {
			return
		}
		status = http.StatusCreated
	default:
		w.Header().Set("Allow", "GET, POST")
		writeJSON(w, http.StatusMethodNotAllowed, map[string]any{"error": "method not allowed"})
		return
	}
	n, err := l.rows.Count()
	switch {
	case err == nil:
		out["count"] = n
	case r.Method == http.MethodGet:
		log.Printf("Waitlist: %v", err)
		writeJSON(w, http.StatusServiceUnavailable, map[string]any{"error": "unavailable"})
		return
	default:
		log.Printf("Waitlist: stored, but %v", err)
	}
	writeJSON(w, status, out)
}

func (l *waitlist) post(w http.ResponseWriter, r *http.Request) bool {
	if ct, _, _ := mime.ParseMediaType(r.Header.Get("Content-Type")); ct != "application/json" {
		writeJSON(w, http.StatusUnsupportedMediaType, map[string]any{"error": "send application/json"})
		return true
	}
	if o := r.Header.Get("Origin"); o != "" && o != l.site && !isLocalOrigin(o) {
		writeJSON(w, http.StatusForbidden, map[string]any{"error": "forbidden"})
		return true
	}
	var in struct {
		Email string `json:"email"`
	}
	http.NewResponseController(w).SetReadDeadline(time.Now().Add(l.bodyWait))
	decoded := json.NewDecoder(http.MaxBytesReader(w, r.Body, 1024)).Decode(&in) == nil
	if !l.limit.allow(clientAddr(r), time.Now()) {
		writeJSON(w, http.StatusTooManyRequests, map[string]any{"error": "too many requests"})
		return true
	}
	email, ok := "", false
	if decoded {
		email, ok = cleanEmail(in.Email)
	}
	if !ok {
		l.limit.release()
		writeJSON(w, http.StatusBadRequest, map[string]any{"error": "invalid email"})
		return true
	}
	added, err := l.rows.Add(email)
	if err != nil {
		l.limit.release()
		log.Printf("Waitlist: %v", err)
		writeJSON(w, http.StatusServiceUnavailable, map[string]any{"error": "unavailable"})
		return true
	}
	if !added {
		l.limit.release()
	}
	return false
}

func isLocalOrigin(o string) bool {
	u, err := url.Parse(o)
	return err == nil && u.Scheme == "http" && (u.Hostname() == "localhost" || u.Hostname() == "127.0.0.1")
}

type waitlistLimiter struct {
	mu       sync.Mutex
	tries    map[string]*waitlistTries
	dailyMax int
	day      string
	rows     int
}

type waitlistTries struct {
	since time.Time
	n     int
}

func newWaitlistLimiter(dailyMax int) *waitlistLimiter {
	return &waitlistLimiter{tries: map[string]*waitlistTries{}, dailyMax: dailyMax}
}

func (l *waitlistLimiter) allow(addr string, now time.Time) bool {
	l.mu.Lock()
	defer l.mu.Unlock()
	if day := now.UTC().Format(time.DateOnly); day != l.day {
		l.day, l.rows = day, 0
	}
	if l.rows >= l.dailyMax {
		return false
	}
	if addr != "" {
		if len(l.tries) >= waitlistMaxAddresses {
			for a, t := range l.tries {
				if now.Sub(t.since) >= time.Hour {
					delete(l.tries, a)
				}
			}
			if len(l.tries) >= waitlistMaxAddresses {
				clear(l.tries)
			}
		}
		t := l.tries[addr]
		if t == nil || now.Sub(t.since) >= time.Hour {
			t = &waitlistTries{since: now}
			l.tries[addr] = t
		}
		if t.n++; t.n > waitlistPerAddress {
			return false
		}
	}
	l.rows++
	return true
}

func (l *waitlistLimiter) release() {
	l.mu.Lock()
	if l.rows > 0 {
		l.rows--
	}
	l.mu.Unlock()
}

func clientAddr(r *http.Request) string {
	s := strings.TrimSpace(r.Header.Get("X-Real-IP"))
	if ip, err := netip.ParseAddr(s); err == nil && ip.Is6() && !ip.Is4In6() {
		return netip.PrefixFrom(ip, 64).Masked().String()
	}
	return s
}

func writeJSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	json.NewEncoder(w).Encode(v)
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
