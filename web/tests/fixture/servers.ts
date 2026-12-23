import path from 'node:path';
import { ALL_LLMS } from '../../src/lib/families';
import { E2E_DIST_DIR, ENGINE_URL, FIXTURE_PORTS, FIXTURE_SEED } from './ports';

const WEB_DIR = path.resolve(__dirname, '../..');
export const REPO_DIR = path.resolve(WEB_DIR, '..');
const WORK_DIR = path.join(WEB_DIR, '.e2e-fixture');
const ENGINE_BIN = path.join(WORK_DIR, 'engine-bin');
const LIVE_HANDS_DIR = path.join(WORK_DIR, 'live-hands');
const STATS_HANDS_DIR = path.join(WORK_DIR, 'stats-hands');
const CROWD_HANDS_DIR = path.join(WORK_DIR, 'crowd-hands');
const EMPTY_HANDS_DIR = path.join(WORK_DIR, 'empty-hands');

const mockModel = (port: number, lineup: string[]) => ({
  command: `uv run --quiet --python 3.11 --no-project --with-requirements requirements.txt python -m uvicorn app:app --host 127.0.0.1 --port ${port} --log-level warning`,
  cwd: path.join(REPO_DIR, 'llm'),
  url: `http://127.0.0.1:${port}/health`,
  env: { LLM_PROVIDER: 'mock', MOCK_SEED: String(FIXTURE_SEED), LINEUP: lineup.join(',') },
});
const liveModel = mockModel(FIXTURE_PORTS.model, [...ALL_LLMS.slice(-1), ...ALL_LLMS.slice(0, 8)]);

const engineEnv = (port: number, handsDir: string, extra: Record<string, string>) => ({
  PORT: String(port),
  HAND_LOG_DIR: handsDir,
  LLM_SERVICE_URL: `http://127.0.0.1:${FIXTURE_PORTS.model}`,
  FIXTURE_SEED: String(FIXTURE_SEED),
  SUPABASE_URL: '',
  SUPABASE_SERVICE_KEY: '',
  TABLE_OPEN_HOUR: '',
  TABLE_CLOSE_HOUR: '',
  TABLE_TIMEZONE: '',
  ...extra,
});

type FixtureServer = { name: string; command: string; url: string; cwd?: string; env?: Record<string, string> };

const servers: FixtureServer[] = [
  {
    ...liveModel,
    name: 'mock model',
    command: `node --experimental-strip-types --no-warnings ${path.join(WEB_DIR, 'tests', 'fixture', 'prepare.ts')} ${WEB_DIR} ${ENGINE_BIN} ${LIVE_HANDS_DIR} ${STATS_HANDS_DIR} ${CROWD_HANDS_DIR} && exec ${liveModel.command}`,
  },
  { name: 'crowd mock model', ...mockModel(FIXTURE_PORTS.crowdModel, ALL_LLMS.slice(7, 16)) },
  {
    name: 'frozen stream',
    command: `node --experimental-strip-types --no-warnings tests/fixture/frozen-stream.ts ${FIXTURE_PORTS.engine} ${FIXTURE_PORTS.model} ${FIXTURE_PORTS.frozenStream}`,
    cwd: WEB_DIR,
    url: `http://127.0.0.1:${FIXTURE_PORTS.frozenStream}/health`,
  },
  {
    name: 'engine',
    command: ENGINE_BIN,
    url: `${ENGINE_URL}/health`,
    env: engineEnv(FIXTURE_PORTS.engine, LIVE_HANDS_DIR, { TABLE_PACE: '0.02', DAILY_CALL_CAP: '1000000', LLM_SERVICE_URL: `http://127.0.0.1:${FIXTURE_PORTS.frozenStream}/model` }),
  },
  {
    name: 'stats engine',
    command: ENGINE_BIN,
    url: `http://localhost:${FIXTURE_PORTS.statsEngine}/health`,
    env: engineEnv(FIXTURE_PORTS.statsEngine, STATS_HANDS_DIR, { TABLE_PACE: '0.05', DAILY_CALL_CAP: '1', TABLES: '5/10:200, 10/20:200' }),
  },
  {
    name: 'crowd engine',
    command: ENGINE_BIN,
    url: `http://localhost:${FIXTURE_PORTS.crowdEngine}/health`,
    env: engineEnv(FIXTURE_PORTS.crowdEngine, CROWD_HANDS_DIR, { TABLE_PACE: '0.05', DAILY_CALL_CAP: '1', TABLES: '5/10:200, 10/20:200', LLM_SERVICE_URL: `http://127.0.0.1:${FIXTURE_PORTS.crowdModel}` }),
  },
  {
    name: 'empty engine',
    command: ENGINE_BIN,
    url: `http://localhost:${FIXTURE_PORTS.emptyEngine}/health`,
    env: engineEnv(FIXTURE_PORTS.emptyEngine, EMPTY_HANDS_DIR, { DAILY_CALL_CAP: '0' }),
  },
  {
    name: 'site',
    command: `curl -fsS -m 60 -o /dev/null http://127.0.0.1:${FIXTURE_PORTS.frozenStream}/__frozen/action && exec npx next start -p ${FIXTURE_PORTS.site}`,
    cwd: WEB_DIR,
    url: `http://localhost:${FIXTURE_PORTS.site}`,
    env: { NEXT_DIST_DIR: E2E_DIST_DIR, NEXT_TELEMETRY_DISABLED: '1' },
  },
];

export const webServers = servers.map(server => ({ ...server, reuseExistingServer: false, timeout: 120_000, stdout: 'ignore' as const, stderr: 'ignore' as const }));
