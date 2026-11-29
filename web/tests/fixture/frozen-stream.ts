import http from 'node:http';

const [enginePort, ownPort] = process.argv.slice(2).map(Number);
const engine = { host: '127.0.0.1', port: enginePort };
const DEFAULT_TABLE = '5-10-200bb';

function frames(onFrame: (type: string, frame: string) => boolean): Promise<void> {
  return new Promise((resolve, reject) => {
    const req = http.get({ ...engine, path: '/stream' }, res => {
      let buffer = '';
      res.setEncoding('utf8');
      res.on('data', chunk => {
        buffer += chunk;
        for (let end = buffer.indexOf('\n\n'); end >= 0; end = buffer.indexOf('\n\n')) {
          const frame = buffer.slice(0, end + 2);
          buffer = buffer.slice(end + 2);
          if (frame.startsWith(':')) continue;
          const type = /"type":"([a-z_]+)"/.exec(frame)?.[1] ?? '';
          if (onFrame(type, frame)) { req.destroy(); resolve(); return; }
        }
      });
    });
    req.on('error', reject);
  });
}

const tableOf = (frame: string) => /"table":"([^"]+)"/.exec(frame)?.[1];

async function everyTableDealt() {
  const waiting = new Set<string>();
  await frames((type, frame) => {
    if (type === 'snapshot') {
      const tables = (JSON.parse(frame.replace(/^data: /, '')) as { payload: { tables: Record<string, { state: { handNumber: number } }> } }).payload.tables;
      for (const [key, t] of Object.entries(tables)) if (t.state.handNumber < 1) waiting.add(key);
      return waiting.size === 0;
    }
    const table = tableOf(frame);
    if (type === 'hand_start' && table) waiting.delete(table);
    return waiting.size === 0;
  });
}

type Recording = { snapshot: string; stats: string; action: string };

async function recordOnce(): Promise<Recording | null> {
  const got = { snapshot: '', stats: '', action: '' };
  let turn: number | null = null;
  await frames((type, frame) => {
    if (type === 'snapshot' && !got.snapshot) {
      const shown = (JSON.parse(frame.replace(/^data: /, '')) as { payload: { tables: Record<string, { turn: { type: string; payload: { turn: number } } | null }> } }).payload.tables[DEFAULT_TABLE]?.turn;
      if (shown?.type !== 'llm_thinking') return true;
      got.snapshot = frame;
      turn = shown.payload.turn;
    } else if (type === 'stats' && got.snapshot && !got.stats) got.stats = frame;
    else if (type === 'llm_action' && got.snapshot && !got.action && tableOf(frame) === DEFAULT_TABLE && frame.includes(`"turn":${turn},`)) got.action = frame;
    return !!got.action && !!got.stats;
  });
  return got.snapshot ? got : null;
}

async function record(): Promise<Recording> {
  await everyTableDealt();
  for (;;) {
    const got = await recordOnce();
    if (got) return got;
  }
}

function onlyTables(snapshot: string, keys: string[] | null) {
  if (!keys) return snapshot;
  const frame = JSON.parse(snapshot.replace(/^data: /, '')) as { payload: { tables: Record<string, unknown> } };
  frame.payload.tables = Object.fromEntries(Object.entries(frame.payload.tables).filter(([key]) => keys.includes(key)));
  return `data: ${JSON.stringify(frame)}\n\n`;
}

type Body = { status: number; encoding: string | undefined; type: string | undefined; bytes: Buffer };

function getBody(path: string): Promise<Body> {
  return new Promise((resolve, reject) => {
    http.get({ ...engine, path }, res => {
      const parts: Buffer[] = [];
      res.on('data', c => parts.push(c));
      res.on('end', () => resolve({ status: res.statusCode ?? 502, encoding: res.headers['content-encoding'], type: res.headers['content-type'], bytes: Buffer.concat(parts) }));
    }).on('error', reject);
  });
}

const bodies = new Map<string, Promise<Body>>();
const bodyOnce = (url: string) => {
  if (!bodies.has(url)) bodies.set(url, getBody(url));
  return bodies.get(url)!;
};

type Client = { streams: Set<http.ServerResponse>; offline: boolean; only: string[] | null };
const clients = new Map<string, Client>();
const clientOf = (id: string) => {
  if (!clients.has(id)) clients.set(id, { streams: new Set(), offline: false, only: null });
  return clients.get(id)!;
};

const cors = { 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'no-store' };
const recorded = record();

const readBody = (req: http.IncomingMessage) => new Promise<string>(resolve => {
  let text = '';
  req.setEncoding('utf8');
  req.on('data', c => { text += c; });
  req.on('end', () => resolve(text));
});

const json = (res: http.ServerResponse, body: unknown) => {
  res.writeHead(200, { ...cors, 'Content-Type': 'application/json' });
  res.end(JSON.stringify(body));
};

async function control(req: http.IncomingMessage, res: http.ServerResponse, id: string, verb: string, url: URL) {
  const client = clientOf(id);
  if (verb === 'drop') {
    const dropped = client.streams.size;
    for (const stream of client.streams) stream.destroy();
    return json(res, { dropped });
  }
  if (verb === 'offline') {
    client.offline = url.searchParams.get('on') === '1';
    const dropped = client.offline ? client.streams.size : 0;
    if (client.offline) for (const stream of client.streams) stream.destroy();
    return json(res, { offline: client.offline, dropped });
  }
  if (verb === 'only') {
    client.only = url.searchParams.get('tables')?.split(',').filter(Boolean) ?? null;
    return json(res, { only: client.only });
  }
  if (verb === 'push') {
    const text = await readBody(req);
    const pushed = text.split('\n').filter(Boolean).map(line => `data: ${line}\n\n`).join('');
    for (const stream of client.streams) stream.write(pushed);
    return json(res, { streams: client.streams.size });
  }
  res.writeHead(404, cors);
  res.end();
}

async function serveEngine(req: http.IncomingMessage, res: http.ServerResponse, client: Client | null, path: string, search: string) {
  const { snapshot, stats } = await recorded;
  if (path === '/stream') {
    if (client?.offline) { res.writeHead(503, cors); res.end(); return; }
    res.writeHead(200, { ...cors, 'Content-Type': 'text/event-stream' });
    res.write(onlyTables(snapshot, client?.only ?? null) + stats);
    if (client) {
      client.streams.add(res);
      res.on('close', () => client.streams.delete(res));
    }
    return;
  }
  if (req.method === 'GET' && path.startsWith('/api/')) {
    const body = await bodyOnce(path + search);
    res.writeHead(body.status, { ...cors, 'Content-Type': body.type ?? 'application/json', ...(body.encoding ? { 'Content-Encoding': body.encoding } : {}) });
    res.end(body.bytes);
    return;
  }
  res.writeHead(404, cors);
  res.end();
}

http.createServer(async (req, res) => {
  const url = new URL(req.url ?? '/', 'http://x');
  const path = url.pathname;
  if (path === '/health') { await recorded; res.writeHead(200, cors); res.end('ok'); return; }
  if (path === '/__frozen/snapshot') { const r = await recorded; res.writeHead(200, { ...cors, 'Content-Type': 'text/plain' }); res.end(r.snapshot + r.stats); return; }
  if (path === '/__frozen/action') { const r = await recorded; res.writeHead(200, { ...cors, 'Content-Type': 'text/plain' }); res.end(r.action); return; }
  const controlled = /^\/__frozen\/c\/([\w-]+)\/(\w+)$/.exec(path);
  if (controlled) { await control(req, res, controlled[1], controlled[2], url); return; }
  const routed = /^\/c\/([\w-]+)(\/.*)$/.exec(path);
  if (routed) { await serveEngine(req, res, clientOf(routed[1]), routed[2], url.search); return; }
  await serveEngine(req, res, null, path, url.search);
}).listen(ownPort, '127.0.0.1');
