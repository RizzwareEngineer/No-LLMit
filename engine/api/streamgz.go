package api

import (
	"bytes"
	"compress/flate"
	"encoding/binary"
	"hash/crc32"
	"net/http"
	"strconv"
	"strings"
	"sync"
	"time"
)

var gzipHeader = []byte{0x1f, 0x8b, 8, 0, 0, 0, 0, 0, 0, 0xff}

var gzFinal = []byte{1, 0, 0, 0xff, 0xff}

var deflaters = sync.Pool{New: func() any {
	w, _ := flate.NewWriter(nil, flate.DefaultCompression)
	return w
}}

func deflateSeg(b []byte) []byte {
	var buf bytes.Buffer
	w := deflaters.Get().(*flate.Writer)
	w.Reset(&buf)
	w.Write(b)
	w.Flush()
	deflaters.Put(w)
	return buf.Bytes()
}

func storedSeg(b []byte) []byte {
	n := uint16(len(b))
	return append([]byte{0, byte(n), byte(n >> 8), byte(^n), byte(^n >> 8)}, b...)
}

var syncMark = storedSeg(nil)

type segment struct{ plain, packed []byte }

func deflated(b []byte) segment { return segment{b, deflateSeg(b)} }

func stored(s string) segment { return segment{[]byte(s), storedSeg([]byte(s))} }

func acceptsGzip(r *http.Request) bool {
	for _, part := range strings.Split(r.Header.Get("Accept-Encoding"), ",") {
		name, params, _ := strings.Cut(strings.TrimSpace(part), ";")
		if !strings.EqualFold(strings.TrimSpace(name), "gzip") {
			continue
		}
		for _, p := range strings.Split(params, ";") {
			k, v, _ := strings.Cut(p, "=")
			if strings.EqualFold(strings.TrimSpace(k), "q") {
				q, err := strconv.ParseFloat(strings.TrimSpace(v), 64)
				return err == nil && q > 0
			}
		}
		return true
	}
	return false
}

type out struct {
	w   http.ResponseWriter
	rc  *http.ResponseController
	gz  bool
	crc uint32
	n   uint32
}

func (o *out) send(wait time.Duration, parts ...segment) error {
	if err := o.rc.SetWriteDeadline(time.Now().Add(wait)); err != nil {
		return err
	}
	for _, p := range append(parts, segment{packed: syncMark}) {
		if o.gz {
			o.crc = crc32.Update(o.crc, crc32.IEEETable, p.plain)
			o.n += uint32(len(p.plain))
			p.plain = p.packed
		}
		if _, err := o.w.Write(p.plain); err != nil {
			return err
		}
	}
	return o.rc.Flush()
}

func (o *out) write(wait time.Duration, b []byte) error {
	if err := o.rc.SetWriteDeadline(time.Now().Add(wait)); err != nil {
		return err
	}
	_, err := o.w.Write(b)
	return err
}

func (o *out) end() {
	if o.gz && o.write(eventWriteWait, o.trailer()) == nil {
		o.rc.Flush()
	}
}

func (o *out) trailer() []byte {
	return binary.LittleEndian.AppendUint32(binary.LittleEndian.AppendUint32(append([]byte{}, gzFinal...), o.crc), o.n)
}
