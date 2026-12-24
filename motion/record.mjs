import fs from 'node:fs';

const [engine, out, seconds, gap, where] = [process.argv[2], process.argv[3], +process.argv[4], +process.argv[5], process.argv[6]];
const sleep = ms => new Promise(done => setTimeout(done, ms));

for (;;) {
  try { if ((await fetch(`${engine}/health`)).ok) break; } catch {}
  await sleep(20);
}
const start = Date.now(), end = start + seconds * 1000;

async function listen() {
  const messages = [], res = await fetch(engine + where, { signal: AbortSignal.timeout(end - Date.now()) });
  const decoder = new TextDecoder();
  let rest = '';
  try {
    for await (const chunk of res.body) {
      const at = Date.now(), parts = (rest + decoder.decode(chunk, { stream: true })).split('\n\n');
      rest = parts.pop();
      for (const part of parts) {
        const lines = part.split('\n'), data = lines.filter(l => l.startsWith('data:')).map(l => l.slice(5).replace(/^ /, ''));
        if (data.length) messages.push({ at, id: lines.find(l => l.startsWith('id:'))?.slice(3).trim() ?? '', data: data.join('\n') });
      }
    }
  } catch (e) {
    if (e.name !== 'TimeoutError') throw e;
  }
  return messages;
}

async function poll(where) {
  const answers = [];
  while (Date.now() < end) {
    const res = await fetch(engine + where), body = await res.text();
    if (body !== answers.at(-1)?.body) answers.push({ at: Date.now(), status: res.status, body });
    await sleep(3000);
  }
  return answers;
}

const streams = [];
for (let t = 0; t < seconds - 20; t += gap) streams.push(sleep(start + t * 1000 - Date.now()).then(listen));
const [usage, timeline, waitlist] = await Promise.all(['/api/usage', '/api/stats/timeline', '/api/waitlist'].map(poll));
const recording = { streams: await Promise.all(streams), answers: { usage, timeline, waitlist } };
fs.writeFileSync(out, JSON.stringify(recording));
const mb = x => (JSON.stringify(x).length / 1e6).toFixed(1);
recording.streams.forEach((m, i) => console.log(`stream ${i}: from ${((m[0].at - start) / 1000).toFixed(1)} s, ${m.length} messages, ${mb(m)} MB`));
for (const [kind, list] of Object.entries(recording.answers)) console.log(`${kind}: ${list.length} different answers, status ${[...new Set(list.map(a => a.status))]}, ${mb(list)} MB`);
