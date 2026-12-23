package store

import (
	"context"
	"encoding/json"
	"fmt"
	"log"
	"net/http"
	"strconv"
	"strings"
	"sync"
	"time"
)

const (
	countTTL     = 30 * time.Second
	countTimeout = 5 * time.Second
)

type memoryWaitlist struct {
	mu     sync.Mutex
	emails map[string]bool
}

func (m *memoryWaitlist) Add(email string) (bool, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	if m.emails[email] {
		return false, nil
	}
	m.emails[email] = true
	return true, nil
}

func (m *memoryWaitlist) Count() (int, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	return len(m.emails), nil
}

type supabaseWaitlist struct {
	supabase

	mu        sync.Mutex
	cached    int
	counted   bool
	cachedErr error
	cachedAt  time.Time
	failedAt  time.Time
}

func (s *supabaseWaitlist) Add(email string) (bool, error) {
	body, _ := json.Marshal(map[string]string{"email": email})
	resp, err := s.do(context.Background(), "POST", "/rest/v1/dataset_waitlist", body, "return=minimal")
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

func (s *supabaseWaitlist) Count() (int, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if time.Since(s.cachedAt) < countTTL || time.Since(s.failedAt) < countTTL {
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
	ctx, cancel := context.WithTimeout(context.Background(), countTimeout)
	defer cancel()
	resp, err := s.do(ctx, "GET", "/rest/v1/dataset_waitlist?select=id&limit=1", nil, "count=exact")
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
