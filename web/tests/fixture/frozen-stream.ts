import http from 'node:http';



const [enginePort, ownPort] = process.argv.slice(2).map(Number);
const engine = { host: '127.0.0.1', port: enginePort };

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

async function everyTableDealt() {
  const waiting = new Set<string>();
  await frames((type, frame) => {
    if (type === 'snapshot') {
      const tables = (JSON.parse(frame.replace(/^data: /, '')) as { payload: { tables: Record<string, { state: { handNumber: number } }> } }).payload.tables;
      for (const [key, t] of Object.entries(tables)) if (t.state.handNumber < 1) waiting.add(key);
      return waiting.size === 0;
    }
    const table = /"table":"([^"]+)"/.exec(frame)?.[1];
    if (type === 'hand_start' && table) waiting.delete(table);
    return waiting.size === 0;
  });
}

async function readUntilSnapshotAndStats(): Promise<string> {
  await everyTableDealt();
  let recorded = '';
  let sawSnapshot = false;
  await frames((type, frame) => {
    if (type === 'snapshot' && !sawSnapshot) { sawSnapshot = true; recorded += frame; }
    if (type === 'stats' && sawSnapshot) { recorded += frame; return true; }
    return false;
  });
  return recorded;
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

const openStreams = new Set<http.ServerResponse>();
const cors = { 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'no-store' };
const recorded = readUntilSnapshotAndStats();

http.createServer(async (req, res) => {
  const url = new URL(req.url ?? '/', 'http://x');
  const path = url.pathname;
  const frames = await recorded;
  if (path === '/health') { res.writeHead(200, cors); res.end('ok'); return; }
  if (path === '/__frozen/drop') {
    const dropped = openStreams.size;
    for (const stream of openStreams) stream.destroy();
    res.writeHead(200, { ...cors, 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ dropped }));
    return;
  }
  if (path === '/__frozen/snapshot') { res.writeHead(200, { ...cors, 'Content-Type': 'text/plain' }); res.end(frames); return; }
  if (path === '/stream') {
    res.writeHead(200, { ...cors, 'Content-Type': 'text/event-stream' });
    res.write(frames);
    openStreams.add(res);
    res.on('close', () => openStreams.delete(res));
    return;
  }
  if (req.method === 'GET' && path.startsWith('/api/')) {
    const body = await bodyOnce(path + url.search);
    res.writeHead(body.status, { ...cors, 'Content-Type': body.type ?? 'application/json', ...(body.encoding ? { 'Content-Encoding': body.encoding } : {}) });
    res.end(body.bytes);
    return;
  }
  res.writeHead(404, cors);
  res.end();
}).listen(ownPort, '127.0.0.1');
