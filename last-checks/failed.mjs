import fs from 'node:fs';
const { suites, stats, errors } = JSON.parse(fs.readFileSync('results.json', 'utf8'));
const plain = s => (s ?? '').replace(/\u001b\[[0-9;]*m/g, '');
const walk = (suite, path) => [...(suite.specs ?? []).flatMap(spec => spec.tests.filter(t => t.status === 'unexpected').map(t => ({ name: [...path, spec.title].join(' > '), ms: t.results.at(-1)?.duration, why: (t.results.at(-1)?.errors ?? []).map(e => plain(e.message).split('\n').filter(l => l.trim()).map(l => l.slice(0, 260)).slice(0, 26).concat(`at ${e.location?.file?.split('/').at(-1)}:${e.location?.line}`).join('\n     ')).join('\n     ---\n     ') }))), ...(suite.suites ?? []).flatMap(s => walk(s, [...path, s.title]))];
const failed = suites.flatMap(s => walk(s, [s.title]));
console.log(`FAILED ${failed.length} of ${stats.expected + stats.unexpected + stats.flaky}, skipped ${stats.skipped}, ${Math.round(stats.duration / 1000)} s`);
for (const e of errors) console.log('ERROR', plain(e.message).slice(0, 400));
for (const f of failed) console.log(`FAIL ${f.name} (${f.ms} ms)\n     ${f.why}`);
