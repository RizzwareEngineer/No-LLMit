import fs from 'node:fs';
const { suites, stats, errors } = JSON.parse(fs.readFileSync('results.json', 'utf8'));
const plain = s => (s ?? '').replace(/\u001b\[[0-9;]*m/g, '');
const walk = (suite, path) => [...(suite.specs ?? []).flatMap(spec => spec.tests.filter(t => t.status === 'unexpected').map(t => ({ name: [...path, spec.title].join(' > '), why: plain(t.results.at(-1)?.error?.message).split('\n').filter(l => l.trim()).slice(0, 5).join(' | ').slice(0, 420) }))), ...(suite.suites ?? []).flatMap(s => walk(s, [...path, s.title]))];
const failed = suites.flatMap(s => walk(s, [s.title]));
console.log(`FAILED ${failed.length} of ${stats.expected + stats.unexpected + stats.flaky}, skipped ${stats.skipped}, ${Math.round(stats.duration / 1000)} s`);
for (const e of errors) console.log('ERROR', plain(e.message).slice(0, 400));
for (const f of failed) console.log(`FAIL ${f.name}\n     ${f.why}`);
