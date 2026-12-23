package waitlist

import (
	"bufio"
	"encoding/json"
	"fmt"
	"log"
	"net"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
	"testing/synctest"
	"time"

	"github.com/rizzwareengineer/no-LLMit/engine/store"
)

func emptyWaitlist() store.Waitlist { return store.Open(store.Config{}).Waitlist }

func waitlistCall(t *testing.T, h http.Handler, method, body string) (int, map[string]any) {
	t.Helper()
	rec := httptest.NewRecorder()
	req := httptest.NewRequest(method, "/api/waitlist", strings.NewReader(body))
	req.Header.Set("Content-Type", "application/json")
	req.RemoteAddr = ""
	h.ServeHTTP(rec, req)
	var out map[string]any
	if err := json.Unmarshal(rec.Body.Bytes(), &out); err != nil {
		t.Fatalf("%s: body is not JSON: %q", method, rec.Body.String())
	}
	return rec.Code, out
}

func TestWaitlistInMemory(t *testing.T) {
	h := New(emptyWaitlist(), 5000, "https://no-llmit.com")
	if code, out := waitlistCall(t, h, "GET", ""); code != 200 || out["count"] != 0.0 {
		t.Errorf("GET empty: %d %v", code, out)
	}
	if code, out := waitlistCall(t, h, "POST", `{"email": " Ada@Example.com "}`); code != 201 || out["count"] != 1.0 || len(out) != 1 {
		t.Errorf("POST new: %d %v", code, out)
	}
	if code, out := waitlistCall(t, h, "POST", `{"email": "ada@example.COM"}`); code != 201 || out["count"] != 1.0 || len(out) != 1 {
		t.Errorf("POST same address, other case: %d %v, want the same reply as a new one", code, out)
	}
	if code, out := waitlistCall(t, h, "GET", ""); code != 200 || out["count"] != 1.0 {
		t.Errorf("GET after: %d %v", code, out)
	}
	for _, m := range []string{"PUT", "DELETE", "PATCH"} {
		if code, _ := waitlistCall(t, h, m, ""); code != 405 {
			t.Errorf("%s: %d", m, code)
		}
	}
}

func TestWaitlistRejectsBadInput(t *testing.T) {
	h := New(emptyWaitlist(), 5000, "https://no-llmit.com")
	bad := []string{"ada", strings.Repeat("a", 243) + "@example.com"}
	for _, email := range bad {
		body, _ := json.Marshal(map[string]string{"email": email})
		if code, out := waitlistCall(t, h, "POST", string(body)); code != 400 || out["error"] != "invalid email" {
			t.Errorf("%q: %d %v", email, code, out)
		}
	}
	if code, _ := waitlistCall(t, h, "POST", `{"email": "`+strings.Repeat("a", 242)+`@example.com"}`); code != 201 {
		t.Errorf("254-character address: %d", code)
	}
	bodies := map[string]string{
		"not json":  "nope",
		"no field":  `{}`,
		"oversized": `{"pad": "` + strings.Repeat("x", 2000) + `", "email": "ok@example.com"}`,
	}
	for name, body := range bodies {
		if code, _ := waitlistCall(t, h, "POST", body); code != 400 && code != 413 {
			t.Errorf("%s: %d", name, code)
		}
	}
	if code, out := waitlistCall(t, h, "GET", ""); code != 200 || out["count"] != 1.0 {
		t.Errorf("only the one valid address should be listed: %d %v", code, out)
	}
}

type fakePostgREST struct {
	mu        sync.Mutex
	emails    map[string]bool
	gets      int
	last      http.Header
	down      bool
	countDown bool
}

func (f *fakePostgREST) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	f.mu.Lock()
	defer f.mu.Unlock()
	counting := r.Method == "GET"
	if counting {
		f.gets++
	}
	switch {
	case f.down || counting && f.countDown:
		w.WriteHeader(500)
	case r.URL.Path != "/rest/v1/dataset_waitlist" || r.Header.Get("apikey") != "k" || r.Header.Get("Authorization") != "Bearer k":
		w.WriteHeader(401)
	case r.Method == "POST":
		f.last = r.Header.Clone()
		var row struct{ Email string }
		json.NewDecoder(r.Body).Decode(&row)
		if f.emails[strings.ToLower(row.Email)] {
			w.WriteHeader(409)
			w.Write([]byte(`{"code":"23505"}`))
			return
		}
		f.emails[strings.ToLower(row.Email)] = true
		w.WriteHeader(201)
	case counting && r.URL.RawQuery == "select=id&limit=1" && r.Header.Get("Prefer") == "count=exact":
		total := fmt.Sprintf("0-0/%d", len(f.emails))
		if len(f.emails) == 0 {
			total = "*/0"
		}
		w.Header().Set("Content-Range", total)
		w.Write([]byte("[]"))
	default:
		w.WriteHeader(400)
	}
}

func (f *fakePostgREST) state() (gets int, last http.Header) {
	f.mu.Lock()
	defer f.mu.Unlock()
	return f.gets, f.last
}

type answeredHere struct{ handler http.Handler }

func (a answeredHere) RoundTrip(r *http.Request) (*http.Response, error) {
	w := httptest.NewRecorder()
	a.handler.ServeHTTP(w, r)
	return w.Result(), nil
}

func TestWaitlistSupabase(t *testing.T) {
	defer func(network http.RoundTripper) { http.DefaultTransport = network }(http.DefaultTransport)
	fake := &fakePostgREST{emails: map[string]bool{}}
	http.DefaultTransport = answeredHere{fake}
	synctest.Test(t, func(t *testing.T) { waitlistThroughTheCountsLife(t, fake) })
}

func waitlistThroughTheCountsLife(t *testing.T, fake *fakePostgREST) {
	const remembered = 30 * time.Second
	h := New(store.Open(store.Config{SupabaseURL: "https://x.supabase.co", SupabaseKey: "k"}).Waitlist, 5000, "https://no-llmit.com")

	if code, out := waitlistCall(t, h, "GET", ""); code != 200 || out["count"] != 0.0 {
		t.Errorf(`GET empty ("*/0"): %d %v`, code, out)
	}
	if code, out := waitlistCall(t, h, "POST", `{"email": "Ada@Example.com"}`); code != 201 || out["count"] != 1.0 {
		t.Errorf("POST new: %d %v", code, out)
	}
	if _, last := fake.state(); last.Get("Prefer") != "return=minimal" || last.Get("Content-Type") != "application/json" {
		t.Errorf("insert headers: %v", last)
	}
	if code, out := waitlistCall(t, h, "POST", `{"email": "ada@example.com"}`); code != 201 || out["count"] != 1.0 || len(out) != 1 {
		t.Errorf("POST duplicate (409): %d %v", code, out)
	}
	if gets, _ := fake.state(); gets != 2 {
		t.Errorf("the table was counted %d times, want 2", gets)
	}

	time.Sleep(remembered)
	if code, out := waitlistCall(t, h, "GET", ""); code != 200 || out["count"] != 1.0 {
		t.Errorf("GET after expiry: %d %v", code, out)
	}
	if gets, _ := fake.state(); gets != 3 {
		t.Errorf("expired cache: counted %d times, want 3", gets)
	}

	fake.mu.Lock()
	fake.down = true
	fake.mu.Unlock()
	time.Sleep(remembered)
	defer func() {
		if gets, _ := fake.state(); gets != 4 {
			t.Errorf("counted %d times by the end, want 4", gets)
		}
	}()
	for range 3 {
		if code, out := waitlistCall(t, h, "GET", ""); code != 200 || out["count"] != 1.0 {
			t.Errorf("GET with the store down: %d %v", code, out)
		}
	}
	if gets, _ := fake.state(); gets != 4 {
		t.Errorf("store down: counted %d times, want 4 (one failed attempt per TTL)", gets)
	}
	if code, out := waitlistCall(t, h, "POST", `{"email": "bob@example.com"}`); code != 503 || out["error"] != "unavailable" {
		t.Errorf("POST with the store down: %d %v", code, out)
	}
}

func TestWaitlistSupabaseDownFromTheStart(t *testing.T) {
	fake := &fakePostgREST{emails: map[string]bool{}, down: true}
	srv := httptest.NewServer(fake)
	defer srv.Close()
	h := New(store.Open(store.Config{SupabaseURL: srv.URL, SupabaseKey: "k"}).Waitlist, 5000, "https://no-llmit.com")
	for range 3 {
		if code, out := waitlistCall(t, h, "GET", ""); code != 503 || out["error"] != "unavailable" {
			t.Errorf("GET: %d %v", code, out)
		}
	}
	if gets, _ := fake.state(); gets != 1 {
		t.Errorf("counted %d times, want 1", gets)
	}
}

func TestASignUpThatIsNotStoredGivesItsPlaceBack(t *testing.T) {
	srv := httptest.NewServer(&fakePostgREST{down: true})
	defer srv.Close()
	h := New(store.Open(store.Config{SupabaseURL: srv.URL, SupabaseKey: "k"}).Waitlist, 1, "https://no-llmit.com")
	for i := range 2 {
		if code := waitlistFrom(h, "203.0.113.7", "ada@example.com"); code != 503 {
			t.Errorf("sign-up %d while the storage is down: %d, want 503", i+1, code)
		}
	}
}

func TestTheLogNamesNoAddress(t *testing.T) {
	defer log.SetOutput(log.Writer())
	var said strings.Builder
	log.SetOutput(&said)
	gone := httptest.NewServer(http.NotFoundHandler())
	gone.Close()
	refusing := httptest.NewServer(&fakePostgREST{down: true})
	defer refusing.Close()
	uncounted := httptest.NewServer(&fakePostgREST{emails: map[string]bool{}, countDown: true})
	defer uncounted.Close()
	for _, url := range []string{gone.URL, refusing.URL, uncounted.URL} {
		before := said.Len()
		waitlistFrom(New(store.Open(store.Config{SupabaseURL: url, SupabaseKey: "k"}).Waitlist, 5000, "https://no-llmit.com"), "203.0.113.7", "ada@example.com")
		if line := said.String()[before:]; !strings.Contains(line, "Waitlist: ") || strings.Contains(line, "ada") || strings.Contains(line, "203.0.113.7") {
			t.Errorf("the log says %q, want a line on the waitlist without the address of a person", line)
		}
	}
}

func TestWaitlistStoredSignUpWithoutCount(t *testing.T) {
	fake := &fakePostgREST{emails: map[string]bool{}, countDown: true}
	srv := httptest.NewServer(fake)
	defer srv.Close()
	h := New(store.Open(store.Config{SupabaseURL: srv.URL, SupabaseKey: "k"}).Waitlist, 5000, "https://no-llmit.com")
	if code, out := waitlistCall(t, h, "POST", `{"email": "ada@example.com"}`); code != 201 || out["count"] != nil || out["error"] != nil {
		t.Errorf("POST new, count failing: %d %v", code, out)
	}
	if code, out := waitlistCall(t, h, "POST", `{"email": "ada@example.com"}`); code != 201 || len(out) != 0 {
		t.Errorf("POST again, count failing: %d %v", code, out)
	}
	if !fake.emails["ada@example.com"] {
		t.Error("the address was not stored")
	}
}

func TestWaitlistCountsOnceUnderABurst(t *testing.T) {
	fake := &fakePostgREST{emails: map[string]bool{"ada@example.com": true}}
	srv := httptest.NewServer(fake)
	defer srv.Close()
	h := New(store.Open(store.Config{SupabaseURL: srv.URL, SupabaseKey: "k"}).Waitlist, 5000, "https://no-llmit.com")
	var wg sync.WaitGroup
	for range 50 {
		wg.Add(1)
		go func() {
			defer wg.Done()
			rec := httptest.NewRecorder()
			h.ServeHTTP(rec, httptest.NewRequest("GET", "/api/waitlist", nil))
			if rec.Code != 200 || !strings.Contains(rec.Body.String(), `"count":1`) {
				t.Errorf("GET: %d %s", rec.Code, rec.Body.String())
			}
		}()
	}
	wg.Wait()
	if gets, _ := fake.state(); gets != 1 {
		t.Errorf("50 simultaneous GETs counted the table %d times, want 1", gets)
	}
}

func waitlistFrom(h http.Handler, addr, email string) int {
	req := httptest.NewRequest("POST", "/api/waitlist", strings.NewReader(`{"email": "`+email+`"}`))
	req.Header.Set("Content-Type", "application/json")
	req.RemoteAddr = addr
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	return rec.Code
}

func TestWaitlistLimitsEachSenderTo5(t *testing.T) {
	list := emptyWaitlist()
	h := New(list, 5000, "https://no-llmit.com")
	for i := range 5 {
		if code := waitlistFrom(h, "203.0.113.7", fmt.Sprintf("a%d@example.com", i)); code != 201 {
			t.Errorf("attempt %d: %d", i+1, code)
		}
	}
	for _, email := range []string{"one-more@example.com", "a0@example.com", "junk"} {
		if code := waitlistFrom(h, "203.0.113.7", email); code != 429 {
			t.Errorf("%q past the limit: %d, want 429", email, code)
		}
	}
	if code := waitlistFrom(h, "203.0.113.8", "other@example.com"); code != 201 {
		t.Errorf("another sender: %d", code)
	}
	for i := range 5 {
		waitlistFrom(h, "2001:db8:1:2::/64", fmt.Sprintf("v6-%d@example.com", i))
	}
	if code := waitlistFrom(h, "2001:db8:1:2::/64", "v6-more@example.com"); code != 429 {
		t.Errorf("same /64 past the limit: %d, want 429", code)
	}
	if code := waitlistFrom(h, "2001:db8:1:3::/64", "v6-next@example.com"); code != 201 {
		t.Errorf("the next /64: %d", code)
	}
	for i := range 5 + 3 {
		if code := waitlistFrom(h, "", fmt.Sprintf("local%d@example.com", i)); code != 201 {
			t.Errorf("local attempt %d: %d", i+1, code)
		}
	}
	if n, _ := list.Count(); n != 2*5+2+5+3 {
		t.Errorf("%d addresses stored", n)
	}
	if code, out := waitlistCall(t, h, "GET", ""); code != 200 || out["count"] == nil {
		t.Errorf("GET is never limited: %d %v", code, out)
	}
}

func TestWaitlistDailyLimit(t *testing.T) {
	h := New(emptyWaitlist(), 2, "https://no-llmit.com")
	for i, want := range []int{201, 201, 400, 201, 429, 429} {
		email := []string{"a@example.com", "a@example.com", "junk", "b@example.com", "c@example.com", "a@example.com"}[i]
		if code := waitlistFrom(h, fmt.Sprintf("203.0.113.%d", i), email); code != want {
			t.Errorf("request %d (%s): %d, want %d", i+1, email, code, want)
		}
	}
	l := newLimiter(2)
	now := time.Date(2026, 11, 9, 23, 59, 0, 0, time.UTC)
	type attempt struct {
		at   time.Time
		want bool
	}
	check := func(rule string, attempts ...attempt) {
		for i, a := range attempts {
			if got := l.allow("", a.at); got != a.want {
				t.Errorf("%s: attempt %d at %s allowed %v, want %v", rule, i+1, a.at.Format(time.TimeOnly), got, a.want)
			}
		}
	}
	check("two rows a day: the third attempt should be refused",
		attempt{now, true}, attempt{now, true}, attempt{now, false})
	l.release()
	check("a released row can be taken again; the limit holds until midnight UTC and resets after it",
		attempt{now, true}, attempt{now, false}, attempt{now.Add(2 * time.Minute), true})
}

type slowList struct{ store.Waitlist }

func (s slowList) Add(email string) (bool, error) {
	time.Sleep(5 * time.Millisecond)
	return s.Waitlist.Add(email)
}

func TestWaitlistDailyLimitHoldsUnderABurst(t *testing.T) {
	list := emptyWaitlist()
	h := New(slowList{list}, 50, "https://no-llmit.com")
	var wg sync.WaitGroup
	for i := range 400 {
		wg.Add(1)
		go func() {
			defer wg.Done()
			waitlistFrom(h, fmt.Sprintf("198.51.%d.%d", i/256, i%256), fmt.Sprintf("burst%d@example.com", i))
		}()
	}
	wg.Wait()
	if n, _ := list.Count(); n != 50 {
		t.Errorf("400 sign-ups at once stored %d rows, want exactly the day's 50", n)
	}
}

func TestWaitlistRefusesOtherSites(t *testing.T) {
	list := emptyWaitlist()
	h := New(list, 1, "https://site.example")
	post := func(ct, origin, email string) int {
		req := httptest.NewRequest("POST", "/api/waitlist", strings.NewReader(`{"email": "`+email+`"}`))
		if ct != "" {
			req.Header.Set("Content-Type", ct)
		}
		if origin != "" {
			req.Header.Set("Origin", origin)
		}
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, req)
		return rec.Code
	}
	for _, c := range []struct {
		ct, origin string
		want       int
	}{
		{"text/plain", "https://evil.example", 415},
		{"", "", 415},
		{"application/x-www-form-urlencoded", "", 415},
		{"application/json", "https://evil.example", 403},
		{"application/json", "https://site.example.evil.example", 403},
	} {
		if code := post(c.ct, c.origin, "junk@example.com"); code != c.want {
			t.Errorf("%q from %q: %d, want %d", c.ct, c.origin, code, c.want)
		}
	}
	if n, _ := list.Count(); n != 0 {
		t.Errorf("%d junk rows stored", n)
	}
	for i, origin := range []string{"https://site.example", "http://localhost:3000", "http://127.0.0.1:3230", ""} {
		if code := post("application/json; charset=utf-8", origin, fmt.Sprintf("ok%d@example.com", i)); code != 201 && !(i > 0 && code == 429) {
			t.Errorf("from %q: %d", origin, code)
		}
	}
	if n, _ := list.Count(); n != 1 {
		t.Errorf("the site's sign-up was not stored first: %d rows", n)
	}
}

func TestWaitlistSlowBodyHoldsNoRow(t *testing.T) {
	h := New(emptyWaitlist(), 1, "https://no-llmit.com").(*waitlist)
	if h.bodyWait != 5*time.Second {
		t.Errorf("a body has %v to arrive, want 5s", h.bodyWait)
	}
	h.bodyWait = 300 * time.Millisecond
	srv := httptest.NewServer(h)
	defer srv.Close()
	conn, err := net.Dial("tcp", srv.Listener.Addr().String())
	if err != nil {
		t.Fatal(err)
	}
	defer conn.Close()
	fmt.Fprint(conn, "POST / HTTP/1.1\r\nHost: x\r\nContent-Type: application/json\r\nContent-Length: 40\r\n\r\n{\"email\": \"sl")
	time.Sleep(50 * time.Millisecond)
	resp, err := http.Post(srv.URL, "application/json", strings.NewReader(`{"email": "real@example.com"}`))
	if err != nil {
		t.Fatal(err)
	}
	resp.Body.Close()
	if resp.StatusCode != 201 {
		t.Errorf("a sign-up while a slow body arrives: %d, want 201", resp.StatusCode)
	}
	conn.SetReadDeadline(time.Now().Add(2 * time.Second))
	slow, err := http.ReadResponse(bufio.NewReader(conn), nil)
	if err != nil {
		t.Fatalf("the slow sender got no answer before its deadline: %v", err)
	}
	if slow.StatusCode == 201 {
		t.Error("the slow sender was signed up")
	}
}

func TestWaitlistLimiterStaysBounded(t *testing.T) {
	l := newLimiter(1000000)
	now := time.Now()
	for i := range 25000 {
		l.allow(fmt.Sprintf("198.51.%d.%d", i/256, i%256), now)
	}
	if len(l.tries) > 10000 {
		t.Errorf("%d senders remembered, want at most 10000", len(l.tries))
	}
	for range triesPerAddress {
		l.allow("203.0.113.7", now)
	}
	if l.allow("203.0.113.7", now.Add(59*time.Minute)) || !l.allow("203.0.113.7", now.Add(61*time.Minute)) {
		t.Error("a sender's allowance should last the hour and return after it")
	}
}

func TestCleanEmail(t *testing.T) {
	good := []string{"ada@example.com", "first.last+tag@sub.example.co.uk", "o'brien@example.ie", " Ada@Example.com ",
		"ada@xn--exmple-cua.de", "a@b.photography", "ada_lovelace@example-mail.org", "1@2.co"}
	for _, s := range good {
		if _, ok := cleanEmail(s); !ok {
			t.Errorf("%q should be accepted", s)
		}
	}
	bad := []string{
		"", "a@.", ".@.", "a@-.-", "a@b..c", "a@-b.com", "a@b", "ada", "@example.com", "a@@example.com", "x,victim@example.com",
		"<script>alert(1)</script>@x.y", `=hyperlink("http://evil.example","x")&"@x.y`, "Ada <ada@example.com>", `"ada"@example.com`,
		"ada@example.com\x00", "ada\x08@example.com", "ada@exam\u2028ple.com", "ada\u00a0b@example.com", "ada\u200b@example.com",
		"ad a@example.com", "ada@example.com\nbcc: x@example.com",
		"a@1.2", "a@127.0.0.1", "a@" + strings.Repeat("x", 64) + ".com", "ada@example.com.",
		"=a1+@evil.example", "=1+1@x.yy", "+1@x.yy", "-1@x.yy",
		"ada\u034f@example.com", "ada\ufe0f@example.com", "ada@ex\u3164ample.com", "ada\u2800@example.com", "ünï@exämple.de", "ａda@example.com",
	}
	for _, s := range bad {
		if _, ok := cleanEmail(s); ok {
			t.Errorf("%q should be refused", s)
		}
	}
}
