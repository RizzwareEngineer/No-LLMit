import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { gunzipSync } from 'node:zlib';

const LIVE_HAND_COUNT = 300;
const webDir = path.resolve(process.argv[2]);
const repoDir = path.resolve(webDir, '..');
const workDir = path.join(webDir, '.e2e-fixture');
const liveHands = path.join(workDir, 'live-hands');
const statsHands = path.join(workDir, 'stats-hands');
const closedHands = path.join(workDir, 'closed-hands');

mkdirSync(liveHands, { recursive: true });
mkdirSync(statsHands, { recursive: true });
mkdirSync(closedHands, { recursive: true });
const snapshot = gunzipSync(readFileSync(path.join(webDir, 'scripts', 'fixture', 'snapshot.jsonl.gz'))).toString('utf8');
writeFileSync(path.join(liveHands, 'hands.jsonl'), snapshot.split('\n').slice(0, LIVE_HAND_COUNT).join('\n') + '\n');
copyFileSync(path.join(repoDir, 'engine', 'stats', 'testdata', 'fixture_hands.jsonl'), path.join(statsHands, 'hands.jsonl'));
execFileSync('go', ['build', '-o', path.join(workDir, 'engine-bin'), '.'], { cwd: path.join(repoDir, 'engine'), stdio: 'inherit' });
