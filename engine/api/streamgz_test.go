package api

import (
	"bufio"
	"compress/gzip"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"regexp"
	"slices"
	"strings"
	"testing"
	"time"
)

func TestThePackedUpdatesDecodeToThePlainOnes(t *testing.T) {
	h := newHub()
	big := []byte(`{"models":[` + strings.Repeat(`{"name":"m","hands":1250,"pnl":-1234567},`, 3000) + `{}]}`)
	h.publishStats(big, json.RawMessage(big))
	h.publishTable("tbl_a", 0, TablePayload{State: GameStatePayload{HandNumber: 9, Players: []PlayerStatePayload{{Name: "A", Stack: 12345}}}})
	h.publishTable("tbl_b", 1, handRow(4))
	whole := h.since(0, true, false)
	h.publishTable("tbl_a", 0, handRow(10))
	h.publishStats(big, json.RawMessage(`{}`))

	w := httptest.NewRecorder()
	o := &out{w: deadlineWriter{w}, rc: http.NewResponseController(deadlineWriter{w}), gz: true}
	w.Write(gzipHeader)
	want := ""
	for _, parts := range [][]segment{whole.parts, h.since(whole.seq, false, true).parts, {heartbeat}} {
		if err := o.send(time.Second, parts...); err != nil {
			t.Fatal(err)
		}
		want += plainOf(update{parts: parts})
	}
	o.end()
	packed := w.Body.Len()
	zr, err := gzip.NewReader(w.Body)
	if err != nil {
		t.Fatal(err)
	}
	got, err := io.ReadAll(zr)
	if err != nil {
		t.Fatal(err)
	}
	if string(got) != want {
		t.Errorf("decoded %d bytes, want the plain %d", len(got), len(want))
	}
	if packed*5 > len(big) {
		t.Errorf("%d bytes on the wire for statistics of %d", packed, len(big))
	}
}

type deadlineWriter struct{ *httptest.ResponseRecorder }

func (deadlineWriter) SetWriteDeadline(time.Time) error { return nil }

func TestAGzippedStreamCarriesThePlainFramesAndEndsWithAValidTrailer(t *testing.T) {
	h := newHub()
	h.life = 600 * time.Millisecond
	h.publishStats([]byte(`{"models":[{"name":"m","pnl":-1250}]}`), statsChangeBody(1))
	h.publishTable("tbl_a", 0, handRow(4))
	srv := httptest.NewServer(http.HandlerFunc(h.handleStream))
	defer srv.Close()

	var bodies []io.Closer
	defer func() {
		for _, b := range bodies {
			b.Close()
		}
	}()
	type stream struct {
		enc string
		r   *bufio.Reader
	}
	open := func(accept string) stream {
		req, _ := http.NewRequest("GET", srv.URL, nil)
		req.Header.Set("Accept-Encoding", accept)
		resp, err := http.DefaultClient.Do(req)
		if err != nil {
			t.Fatal(err)
		}
		bodies = append(bodies, resp.Body)
		var body io.Reader = resp.Body
		if resp.Header.Get("Content-Encoding") == "gzip" {
			if body, err = gzip.NewReader(resp.Body); err != nil {
				t.Fatal(err)
			}
		}
		return stream{resp.Header.Get("Content-Encoding"), bufio.NewReader(body)}
	}
	next := func(s stream) string {
		f, err := readBlock(s.r)
		if err != nil {
			t.Fatalf("%q: %v", s.enc, err)
		}
		return f
	}
	zs, ps := open("gzip, deflate, br, zstd"), open("identity")
	if zs.enc != "gzip" || ps.enc != "" {
		t.Fatalf("Content-Encoding %q with gzip accepted, %q without", zs.enc, ps.enc)
	}
	z := []string{next(zs), next(zs)}
	p := []string{next(ps), next(ps)}
	h.publishTable("tbl_a", 0, handRow(5))
	z, p = append(z, next(zs)), append(p, next(ps))
	if !strings.Contains(z[0], `"handNumber":4`) || !strings.Contains(z[1], `"pnl":-1250`) || !strings.Contains(z[2], `"handNumber":5`) {
		t.Errorf("gzipped frames %q", z)
	}
	now := regexp.MustCompile(`"now":\d+`)
	for i := range z {
		if now.ReplaceAllString(z[i], "") != now.ReplaceAllString(p[i], "") {
			t.Errorf("gzipped frame %d %q differs from the plain %q", i, z[i], p[i])
		}
	}
	if _, err := io.ReadAll(zs.r); err != nil {
		t.Errorf("gzip body to EOF: %v", err)
	}
}

func TestAcceptsGzipParsesQ(t *testing.T) {
	for _, c := range []struct {
		accept string
		want   bool
	}{
		{"gzip", true}, {"GZIP", true}, {"gzip;q=0.5", true}, {"br, GZIP;q=0.5", true}, {"gzip; q=1", true},
		{"gzip;q=0", false}, {"gzip;Q=0", false}, {"gzip;q=0.", false}, {"gzip;q=0.000", false},
		{"gzip; q = 0", false}, {"gzip;q=abc", false}, {"br, gzip;q=0", false},
		{"identity", false}, {"", false}, {"deflate", false},
	} {
		r, _ := http.NewRequest("GET", "/", nil)
		r.Header.Set("Accept-Encoding", c.accept)
		if acceptsGzip(r) != c.want {
			t.Errorf("Accept-Encoding %q: gzip %v", c.accept, !c.want)
		}
	}
}

type keepingWriter struct {
	deadlineWriter
	kept [][]byte
}

func (k *keepingWriter) Write(b []byte) (int, error) {
	k.kept = append(k.kept, b)
	return len(b), nil
}

func TestALargePartIsWrittenFromTheSharedBytes(t *testing.T) {
	large := []byte(strings.Repeat(`{"name":"m","pnl":-1250},`, 40000))
	part := deflated(large)
	for _, c := range []struct {
		gz     bool
		shared []byte
	}{{false, part.plain}, {true, part.packed}} {
		w := &keepingWriter{deadlineWriter: deadlineWriter{httptest.NewRecorder()}}
		o := &out{w: w, rc: http.NewResponseController(w), gz: c.gz}
		if err := o.send(time.Second, stored("data: "), part, stored("\n\n")); err != nil {
			t.Fatal(err)
		}
		if !slices.ContainsFunc(w.kept, func(b []byte) bool { return len(b) == len(c.shared) && &b[0] == &c.shared[0] }) {
			t.Errorf("gzip %v: the large part reached the response as a copy", c.gz)
		}
	}
}
