import type {
  ButtonCardPayload,
  GameStatePayload,
  PlayerStatePayload,
  StreamFrame,
  TableNoticePayload,
} from './contract';

export const API_URL = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:8080';
export const SITE_URL = new URL(process.env.NEXT_PUBLIC_SITE_URL || 'https://no-llmit.com');
const STREAM_URL = `${API_URL}/live`;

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


export type { ButtonCardPayload, TableNoticePayload };
export type PlayerState = PlayerStatePayload;
export type GameState = GameStatePayload;

type ConnectionStatus = 'open' | 'reconnecting' | 'gave_up';

export class GameStream {
  private es: EventSource | null = null;
  private reconnectAttempts = 0;
  private maxReconnectAttempts = 10;
  private reconnectDelay = 2000;
  private reconnectTimeout: ReturnType<typeof setTimeout> | null = null;
  private lastEventId = '';
  onStatus?: (status: ConnectionStatus) => void;
  onMessage?: (message: StreamFrame, receivedAt: number, first: boolean) => void;

  connect(): Promise<void> {
    this.es?.close();
    const early = adoptEarly();
    const es = (this.es = early?.es ?? new EventSource(this.lastEventId ? `${STREAM_URL}?lastEventId=${this.lastEventId}` : STREAM_URL));
    let first = true;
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
        try {
          this.onMessage?.(JSON.parse(event.data) as StreamFrame, at, first);
          first = false;
          this.lastEventId = event.lastEventId || this.lastEventId;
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

  private handleReconnect() {
    if (this.reconnectTimeout) {
      return;
    }
    const gaveUp = this.reconnectAttempts >= this.maxReconnectAttempts;
    if (!gaveUp) this.reconnectAttempts++;
    const delay = this.reconnectAttempts === 1
      ? Math.random() * 1000
      : this.reconnectDelay * this.reconnectAttempts * (0.5 + Math.random());
    this.reconnectTimeout = setTimeout(() => {
      this.reconnectTimeout = null;
      this.connect().catch(() => {});
    }, delay);
    this.onStatus?.(gaveUp ? 'gave_up' : 'reconnecting');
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
