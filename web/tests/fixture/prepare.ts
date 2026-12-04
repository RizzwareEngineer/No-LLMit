import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { gunzipSync } from 'node:zlib';

const LIVE_HAND_COUNT = 300;
const CROWD_SEATS = 9;
const CROWD_SESSIONS = 10;
const CROWD_TABLES = ['5-10-200bb', '10-20-200bb'];
const webDir = path.resolve(process.argv[2]);
const repoDir = path.resolve(webDir, '..');
const workDir = path.join(webDir, '.e2e-fixture');
const liveHands = path.join(workDir, 'live-hands');
const statsHands = path.join(workDir, 'stats-hands');
const crowdHands = path.join(workDir, 'crowd-hands');

mkdirSync(liveHands, { recursive: true });
mkdirSync(statsHands, { recursive: true });
mkdirSync(crowdHands, { recursive: true });
const snapshot = gunzipSync(readFileSync(path.join(webDir, 'tests', 'fixture', 'snapshot.jsonl.gz'))).toString('utf8');
writeFileSync(path.join(liveHands, 'hands.jsonl'), snapshot.split('\n').slice(0, LIVE_HAND_COUNT).join('\n') + '\n');
const roster = [...readFileSync(path.join(repoDir, 'llm', 'registry.py'), 'utf8').matchAll(/^ {4}"([^"]+)": "[^"]+",$/gm)].map(m => m[1]);
const seated = roster.slice(0, CROWD_SEATS);
const named = new RegExp(`"(${seated.map(n => n.replace(/[.+]/g, '\\$&')).join('|')})"`, 'g');
const dealt = snapshot.split('\n').filter(Boolean);
const perSession = Math.ceil(dealt.length / CROWD_SESSIONS);
writeFileSync(path.join(crowdHands, 'hands.jsonl'), dealt.map((hand, i) => {
  const session = Math.floor(i / perSession), start = session * CROWD_SEATS;
  return hand.replace('"table_id":', `"table_key":${JSON.stringify(CROWD_TABLES[session % CROWD_TABLES.length])},"table_id":`).replace(named, (_, n: string) => JSON.stringify(roster[(start + seated.indexOf(n)) % roster.length]));
}).join('\n') + '\n');
copyFileSync(path.join(repoDir, 'engine', 'stats', 'testdata', 'fixture_hands.jsonl'), path.join(statsHands, 'hands.jsonl'));
execFileSync('go', ['build', '-o', path.join(workDir, 'engine-bin'), '.'], { cwd: path.join(repoDir, 'engine'), stdio: 'inherit' });
