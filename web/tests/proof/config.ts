import { defineConfig } from '@playwright/test';
import { SITE_URL } from '../fixture/ports';
import { webServers } from '../fixture/servers';

export default defineConfig({
  testDir: '.',
  testMatch: 'run.ts',
  workers: 1,
  timeout: 300_000,
  expect: { timeout: 20_000 },
  reporter: [['list']],
  use: {
    baseURL: SITE_URL,
    serviceWorkers: 'block',
    browserName: 'chromium',
    viewport: { width: 1440, height: 790 },
    deviceScaleFactor: 1,
    reducedMotion: 'reduce',
    locale: 'en-US',
    timezoneId: 'UTC',
    launchOptions: { args: ['--disable-partial-raster', '--disable-skia-runtime-opts', '--force-color-profile=srgb'] },
  },
  webServer: webServers.map(({ name, ...server }) => ({ ...server, name, reuseExistingServer: false, timeout: 120_000, stdout: 'ignore' as const, stderr: 'ignore' as const })),
});
