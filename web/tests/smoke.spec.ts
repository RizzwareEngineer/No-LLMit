import { execFile } from 'node:child_process';
import path from 'node:path';
import { expect, test } from '@playwright/test';
import { SITE_URL, STATS_ENGINE_URL } from './fixture/ports';
import { REPO_DIR } from './fixture/servers';

test('scripts/smoke.sh passes against the fixture engine and site', async () => {
  const run = await new Promise<{ code: number | null; output: string }>(done => {
    const child = execFile('bash', [path.join(REPO_DIR, 'scripts', 'smoke.sh'), STATS_ENGINE_URL, SITE_URL], (_, output) => done({ code: child.exitCode, output }));
  });
  expect(run.code, run.output).toBe(0);
});
