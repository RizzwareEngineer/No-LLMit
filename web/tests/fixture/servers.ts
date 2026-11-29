import path from 'node:path';
import { E2E_DIST_DIR, ENGINE_URL, FIXTURE_PORTS, FIXTURE_SEED } from './ports';

export const WEB_DIR = path.resolve(__dirname, '../..');
export const REPO_DIR = path.resolve(WEB_DIR, '..');
export const WORK_DIR = path.join(WEB_DIR, '.e2e-fixture');
export const ENGINE_BIN = path.join(WORK_DIR, 'engine-bin');
export const LIVE_HANDS_DIR = path.join(WORK_DIR, 'live-hands');
export const STATS_HANDS_DIR = path.join(WORK_DIR, 'stats-hands');
export const CLOSED_HANDS_DIR = path.join(WORK_DIR, 'closed-hands');
export const LIVE_HAND_COUNT = 300;
export const STATS_FIXTURE_HANDS = path.join(REPO_DIR, 'engine', 'stats', 'testdata', 'fixture_hands.jsonl');

const engineEnv = (port: number, handsDir: string, extra: Record<string, string>) => ({
  PORT: String(port),
  HAND_LOG_DIR: handsDir,
  LLM_SERVICE_URL: `http://127.0.0.1:${FIXTURE_PORTS.model}`,
  FIXTURE_SEED: String(FIXTURE_SEED),
  SUPABASE_URL: '',
  SUPABASE_SERVICE_KEY: '',
  DEV_CONTROLS: '',
  TABLE_TIMEZONE: '',
  ...extra,
});

const hourNow = new Date().getUTCHours();
export const CLOSED_HOURS = hourNow >= 12 ? { open: 0, close: 1 } : { open: 13, close: 14 };

type FixtureServer = { name: string; command: string; url: string; cwd?: string; env?: Record<string, string> };

export const webServers: FixtureServer[] = [
  {
    name: 'mock model',
    command: `node --experimental-strip-types --no-warnings ${path.join(WEB_DIR, 'tests', 'fixture', 'prepare.ts')} ${WEB_DIR} && exec uv run --quiet --python 3.11 --no-project --with-requirements requirements.txt python -m uvicorn app:app --host 127.0.0.1 --port ${FIXTURE_PORTS.model} --log-level warning`,
    cwd: path.join(REPO_DIR, 'llm'),
    url: `http://127.0.0.1:${FIXTURE_PORTS.model}/health`,
    env: { LLM_PROVIDER: 'mock', MOCK_SEED: String(FIXTURE_SEED) },
  },
  {
    name: 'engine',
    command: ENGINE_BIN,
    url: `${ENGINE_URL}/health`,
    env: engineEnv(FIXTURE_PORTS.engine, LIVE_HANDS_DIR, { TABLE_PACE: '0.02', DAILY_CALL_CAP: '1000000' }),
  },
  {
    name: 'stats engine',
    command: ENGINE_BIN,
    url: `http://localhost:${FIXTURE_PORTS.statsEngine}/health`,
    env: engineEnv(FIXTURE_PORTS.statsEngine, STATS_HANDS_DIR, { TABLE_PACE: '0.05', DAILY_CALL_CAP: '1', TABLES: '5/10:200, 10/20:200' }),
  },
  {
    name: 'closed engine',
    command: ENGINE_BIN,
    url: `http://localhost:${FIXTURE_PORTS.closedEngine}/health`,
    env: engineEnv(FIXTURE_PORTS.closedEngine, CLOSED_HANDS_DIR, { TABLE_PACE: '0.02', TABLES: '1/2:100', TABLE_TIMEZONE: 'UTC', TABLE_OPEN_HOUR: String(CLOSED_HOURS.open), TABLE_CLOSE_HOUR: String(CLOSED_HOURS.close) }),
  },
  {
    name: 'frozen stream',
    command: `node --experimental-strip-types --no-warnings tests/fixture/frozen-stream.ts ${FIXTURE_PORTS.engine} ${FIXTURE_PORTS.frozenStream}`,
    cwd: WEB_DIR,
    url: `http://127.0.0.1:${FIXTURE_PORTS.frozenStream}/health`,
  },
  {
    name: 'site',
    command: `npx next start -p ${FIXTURE_PORTS.site}`,
    cwd: WEB_DIR,
    url: `http://localhost:${FIXTURE_PORTS.site}`,
    env: { NEXT_DIST_DIR: E2E_DIST_DIR, NEXT_TELEMETRY_DISABLED: '1' },
  },
];
