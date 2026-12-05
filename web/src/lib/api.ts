import type {
  ButtonCardPayload,
  ButtonWinnerPayload,
  GameStatePayload,
  LLMActionPayload,
  LLMThinkingPayload,
  PlayerStatePayload,
  StreamFrame,
  TableNoticePayload,
} from './contract';

export const API_URL = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:8080';
export const SITE_URL = new URL(process.env.NEXT_PUBLIC_SITE_URL || 'https://no-llmit.com');
const STREAM_URL = `${API_URL}/stream`;

type Early = { es: EventSource; q: [MessageEvent, number][]; sink: ((e: MessageEvent, at: number) => void) | null };
export const EARLY_STREAM = `(function(){try{var es=new EventSource(${JSON.stringify(STREAM_URL)}),s={es:es,q:[],sink:null};es.onmessage=function(e){var t=Date.now();s.sink?s.sink(e,t):s.q.push([e,t])};window.__earlyStream=s}catch(e){}})()`;
const adoptEarly = (): Early | null => {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as { __earlyStream?: Early };
  const s = w.__earlyStream ?? null;
  w.__earlyStream = undefined;
  if (!s || s.es.readyState === EventSource.CLOSED) { s?.es.close(); return null; }
  return s;
};


export type { ButtonCardPayload, ButtonWinnerPayload, LLMActionPayload, LLMThinkingPayload, TableNoticePayload };
export type ServerMessage = StreamFrame;
export type PlayerState = PlayerStatePayload;
export type GameState = GameStatePayload;

type ConnectionStatus = 'open' | 'reconnecting' | 'gave_up';

export class GameStream {
  private es: EventSource | null = null;
  private reconnectAttempts = 0;
  private maxReconnectAttempts = 10;
  private reconnectDelay = 2000;
  private reconnectTimeout: ReturnType<typeof setTimeout> | null = null;
  private base: number | null = null;
  private top: number | null = null;
  onStatus?: (status: ConnectionStatus) => void;
  onMessage?: (message: ServerMessage, receivedAt: number) => void;

  connect(): Promise<void> {
    this.es?.close();
    const early = adoptEarly();
    const es = (this.es = early?.es ?? new EventSource(this.resumeUrl()));
    let seen = '', prev: number | null = null;
    return new Promise((resolve, reject) => {
      es.onopen = () => {
        this.onStatus?.('open');
        resolve();
      };
      if (early && es.readyState === 1) es.onopen(new Event('open'));
      es.onerror = () => {
        es.close();
        reject(new Error('stream error'));
        if (this.es !== es) return;
        this.es = null;
        this.handleReconnect();
      };
      const onMessage = (event: MessageEvent, at = Date.now()) => {
        this.reconnectAttempts = 0;
        const id = event.lastEventId ?? '';
        if (id !== seen) {
          seen = id;
          const base = /^\d+$/.test(id) && prev !== null ? Number(id) - prev : NaN;
          this.base = Number.isSafeInteger(base) && base >= 0 ? base : null;
        }
        prev = null;
        try {
          const m = JSON.parse(event.data) as ServerMessage;
          const seq = Number.isSafeInteger(m.seq) ? m.seq : null;
          if (m.type === 'snapshot') { this.base = null; this.top = seq; }
          else if (seq !== null && this.top !== null) this.top = Math.max(this.top, seq);
          prev = seq;
          this.onMessage?.(m, at);
        } catch (e) {
          console.error('Failed to parse message:', e);
        }
      };
      if (early) {
        early.sink = onMessage;
        early.q.splice(0).forEach(([e, at]) => onMessage(e, at));
      } else es.onmessage = e => onMessage(e);
    });
  }

  private resumeUrl() {
    const id = this.base === null || this.top === null ? NaN : this.base + this.top;
    return Number.isSafeInteger(id) ? `${STREAM_URL}?lastEventId=${id}` : STREAM_URL;
  }

  private handleReconnect() {
    if (this.reconnectTimeout) {
      return;
    }
    if (this.reconnectAttempts >= this.maxReconnectAttempts) {
      console.error('Max reconnection attempts reached');
      this.onStatus?.('gave_up');
      return;
    }
    this.reconnectAttempts++;
    const delay = this.reconnectAttempts === 1
      ? Math.random() * 1000
      : this.reconnectDelay * this.reconnectAttempts * (0.5 + Math.random());
    this.reconnectTimeout = setTimeout(() => {
      this.reconnectTimeout = null;
      this.connect().catch(() => {});
    }, delay);
    this.onStatus?.('reconnecting');
  }

  retry() {
    this.disconnect();
    this.onStatus?.('reconnecting');
    this.connect().catch(() => {});
  }

  disconnect() {
    if (this.reconnectTimeout) {
      clearTimeout(this.reconnectTimeout);
      this.reconnectTimeout = null;
    }
    this.es?.close();
    this.es = null;
    this.reconnectAttempts = 0;
  }
}
