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

type packedBody struct {
	rest []byte
	bare bool
}

func packBody(body []byte) packedBody {
	return packedBody{deflateSeg(append(append([]byte{}, body[1:]...), "\n\n"...)), len(body) <= 2}
}

func (p packedBody) frame(seq uint64) []byte {
	pre := strconv.AppendUint([]byte(`data: {"seq":`), seq, 10)
	if !p.bare {
		pre = append(pre, ',')
	}
	return append(storedSeg(pre), p.rest...)
}

var packedHeartbeat = storedSeg(heartbeat)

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

func (o *out) send(plain, packed []byte, wait time.Duration) error {
	b := plain
	if o.gz {
		if packed == nil {
			packed = deflateSeg(plain)
		}
		b = packed
		o.crc = crc32.Update(o.crc, crc32.IEEETable, plain)
		o.n += uint32(len(plain))
	}
	return send(o.w, o.rc, b, wait)
}

func (o *out) end() {
	if o.gz && send(o.w, o.rc, o.trailer(), eventWriteWait) == nil {
		o.rc.Flush()
	}
}

func (o *out) trailer() []byte {
	return binary.LittleEndian.AppendUint32(binary.LittleEndian.AppendUint32(append([]byte{}, gzFinal...), o.crc), o.n)
}
