import { defineConfig, devices } from '@playwright/test';
import { SITE_URL } from './tests/fixture/ports';
import { webServers } from './tests/fixture/servers';

export default defineConfig({
  testDir: './tests',
  testMatch: '*.spec.ts',
  fullyParallel: true,
  forbidOnly: true,
  retries: 0,
  workers: 4,
  timeout: 30_000,
  expect: { timeout: 10_000 },
  reporter: [['list']],
  use: {
    baseURL: SITE_URL,
    trace: 'off',
    serviceWorkers: 'block',
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 } } }],
  webServer: webServers.map(({ name, ...server }) => ({ ...server, name, reuseExistingServer: false, timeout: 120_000, stdout: 'ignore' as const, stderr: 'ignore' as const })),
});
