package api

import (
	"bytes"
	"cmp"
	"context"
	"encoding/json"
	"fmt"
	"log"
	"mime"
	"net/http"
	"net/mail"
	"net/netip"
	"net/url"
	"os"
	"strconv"
	"strings"
	"sync"
	"time"
)

const (
	waitlistCountTTL     = 30 * time.Second
	waitlistCountTimeout = 5 * time.Second
	waitlistPerAddress   = 5
	waitlistMaxAddresses = 10000
)

var waitlistBodyWait = 5 * time.Second

type waitlistStore interface {
	add(email string) (added bool, err error)
	count() (int, error)
}

func newWaitlist() waitlistStore {
	if base, key := supabaseEnv(); base != "" {
		return &supabaseWaitlist{url: base, key: key, http: &http.Client{Timeout: 15 * time.Second}}
	}
	return &memoryWaitlist{emails: map[string]bool{}}
}

func waitlistHandler(store waitlistStore, dailyMax int) http.HandlerFunc {
	limit := newWaitlistLimiter(dailyMax)
	site := strings.TrimSuffix(cmp.Or(os.Getenv("SITE_URL"), "https://nollmit.vercel.app"), "/")
	return func(w http.ResponseWriter, r *http.Request) {
		status, out := http.StatusOK, map[string]any{}
		switch r.Method {
		case http.MethodGet:
		case http.MethodPost:
			if ct, _, _ := mime.ParseMediaType(r.Header.Get("Content-Type")); ct != "application/json" {
				writeJSON(w, http.StatusUnsupportedMediaType, map[string]any{"error": "send application/json"})
				return
			}
			if o := r.Header.Get("Origin"); o != "" && o != site && !isLocalOrigin(o) {
				writeJSON(w, http.StatusForbidden, map[string]any{"error": "forbidden"})
				return
			}
			var in struct {
				Email string `json:"email"`
			}
			http.NewResponseController(w).SetReadDeadline(time.Now().Add(waitlistBodyWait))
			decoded := json.NewDecoder(http.MaxBytesReader(w, r.Body, 1024)).Decode(&in) == nil
			if !limit.allow(clientAddr(r), time.Now()) {
				writeJSON(w, http.StatusTooManyRequests, map[string]any{"error": "too many requests"})
				return
			}
			email, ok := "", false
			if decoded {
				email, ok = cleanEmail(in.Email)
			}
			if !ok {
				limit.release()
				writeJSON(w, http.StatusBadRequest, map[string]any{"error": "invalid email"})
				return
			}
			added, err := store.add(email)
			if err != nil {
				limit.release()
				log.Printf("Waitlist: %v", err)
				writeJSON(w, http.StatusServiceUnavailable, map[string]any{"error": "unavailable"})
				return
			}
			if !added {
				limit.release()
			}
			status = http.StatusCreated
		default:
			w.Header().Set("Allow", "GET, POST")
			writeJSON(w, http.StatusMethodNotAllowed, map[string]any{"error": "method not allowed"})
			return
		}
		n, err := store.count()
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

type memoryWaitlist struct {
	mu     sync.Mutex
	emails map[string]bool
}

func (m *memoryWaitlist) add(email string) (bool, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	if m.emails[email] {
		return false, nil
	}
	m.emails[email] = true
	return true, nil
}

func (m *memoryWaitlist) count() (int, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	return len(m.emails), nil
}

type supabaseWaitlist struct {
	url  string
	key  string
	http *http.Client

	mu        sync.Mutex
	cached    int
	counted   bool
	cachedErr error
	cachedAt  time.Time
	failedAt  time.Time
}

func (s *supabaseWaitlist) do(ctx context.Context, method, query string, body []byte, prefer string) (*http.Response, error) {
	req, err := http.NewRequestWithContext(ctx, method, s.url+"/rest/v1/dataset_waitlist"+query, bytes.NewReader(body))
	if err != nil {
		return nil, err
	}
	setSupabaseAuth(req, s.key)
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Prefer", prefer)
	return s.http.Do(req)
}

func (s *supabaseWaitlist) add(email string) (bool, error) {
	body, _ := json.Marshal(map[string]string{"email": email})
	resp, err := s.do(context.Background(), "POST", "", body, "return=minimal")
	if err != nil {
		return false, err
	}
	resp.Body.Close()
	switch resp.StatusCode {
	case http.StatusCreated:
		s.mu.Lock()
		s.cached++
		s.cachedAt = time.Time{}
		s.mu.Unlock()
		return true, nil
	case http.StatusConflict:
		return false, nil
	default:
		return false, fmt.Errorf("insert: status %d", resp.StatusCode)
	}
}

func (s *supabaseWaitlist) count() (int, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if time.Since(s.cachedAt) < waitlistCountTTL || time.Since(s.failedAt) < waitlistCountTTL {
		return s.cached, s.cachedErr
	}
	n, err := s.fetchCount()
	switch {
	case err == nil:
		s.cached, s.counted, s.cachedErr, s.cachedAt, s.failedAt = n, true, nil, time.Now(), time.Time{}
	case s.counted:
		log.Printf("Waitlist: serving the last total: %v", err)
		s.cachedErr, s.failedAt = nil, time.Now()
	default:
		s.cachedErr, s.failedAt = err, time.Now()
	}
	return s.cached, s.cachedErr
}

func (s *supabaseWaitlist) fetchCount() (int, error) {
	ctx, cancel := context.WithTimeout(context.Background(), waitlistCountTimeout)
	defer cancel()
	resp, err := s.do(ctx, "GET", "?select=id&limit=1", nil, "count=exact")
	if err != nil {
		return 0, err
	}
	resp.Body.Close()
	if resp.StatusCode >= 300 {
		return 0, fmt.Errorf("count: status %d", resp.StatusCode)
	}
	return contentRangeTotal(resp.Header.Get("Content-Range"))
}

func contentRangeTotal(h string) (int, error) {
	_, total, ok := strings.Cut(h, "/")
	n, err := strconv.Atoi(total)
	if !ok || err != nil {
		return 0, fmt.Errorf("no total in Content-Range %q", h)
	}
	return n, nil
}
