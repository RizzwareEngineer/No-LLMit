export function standIns(rec) {
  let s = 7;
  Math.random = () => {
    s = (s + 0x6D2B79F5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };

  window.__streams = 0;
  window.EventSource = class extends EventTarget {
    static CONNECTING = 0;
    static OPEN = 1;
    static CLOSED = 2;
    readyState = 0;
    onopen = null;
    onmessage = null;
    onerror = null;
    timer = 0;
    constructor(url) {
      super();
      this.url = String(url);
      window.__streams++;
      this.timer = setTimeout(() => {
        this.readyState = 1;
        this.tell('open', new Event('open'));
        this.next(0);
      }, 5);
    }
    tell(kind, e) { this[`on${kind}`]?.(e); this.dispatchEvent(e); }
    next(i) {
      const m = rec.messages[i];
      if (!m || this.readyState === 2) return;
      this.timer = setTimeout(() => {
        this.tell('message', new MessageEvent('message', { data: m.data, lastEventId: m.id }));
        this.next(i + 1);
      }, Math.max(0, m.at - Date.now()));
    }
    close() { this.readyState = 2; clearTimeout(this.timer); }
  };

  const real = window.fetch.bind(window);
  window.fetch = (input, init) => {
    const url = typeof input === 'string' ? input : input.url ?? String(input);
    if (!url.startsWith('http://localhost:8190')) return real(input, init);
    const answers = rec.answers[url.includes('usage') ? 'usage' : url.includes('timeline') ? 'timeline' : 'waitlist'];
    return new Promise(done => setTimeout(() => {
      const a = answers.findLast(x => x.at <= Date.now()) ?? answers[0];
      done(new Response(a.body, { status: a.status, headers: { 'Content-Type': 'application/json' } }));
    }, 20));
  };

  window.__at = (css, text, nth) => {
    const words = text && new RegExp(text);
    const el = [...document.querySelectorAll(css)].filter(e => {
      if (words && !words.test((e.getAttribute('aria-label') ?? e.textContent).trim())) return false;
      const r = e.getBoundingClientRect();
      return r.width > 0 && r.height > 0 && getComputedStyle(e).visibility !== 'hidden' && r.bottom > 0 && r.top < innerHeight && r.right > 0 && r.left < innerWidth;
    })[nth ?? 0];
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return [r.x, r.y, r.width, r.height];
  };
}
