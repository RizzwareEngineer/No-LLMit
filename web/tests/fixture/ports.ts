export const FIXTURE_PORTS = {
  model: 5290,
  crowdModel: 5295,
  engine: 8190,
  statsEngine: 8193,
  frozenStream: 8192,
  crowdEngine: 8195,
  emptyEngine: 8196,
  site: 3401,
} as const;

export const FIXTURE_SEED = 7;

export const ENGINE_URL = `http://localhost:${FIXTURE_PORTS.engine}`;
export const SITE_URL = `http://localhost:${FIXTURE_PORTS.site}`;
export const FROZEN_URL = `http://localhost:${FIXTURE_PORTS.frozenStream}`;
export const EMPTY_ENGINE_URL = `http://localhost:${FIXTURE_PORTS.emptyEngine}`;
export const STATS_ENGINE_URL = `http://localhost:${FIXTURE_PORTS.statsEngine}`;
export const CROWD_ENGINE_URL = `http://localhost:${FIXTURE_PORTS.crowdEngine}`;
export const E2E_DIST_DIR = '.next-e2e';
