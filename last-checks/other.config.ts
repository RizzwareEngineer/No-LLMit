import { devices } from '@playwright/test';
import base from './playwright.config';

const webkit = process.env.ENGINE === 'webkit';
export default {
  ...base,
  workers: 1,
  timeout: 180_000,
  expect: { timeout: 40_000 },
  projects: [{ name: process.env.ENGINE, use: { ...devices[webkit ? 'Desktop Safari' : 'Desktop Firefox'], viewport: { width: 1440, height: 900 }, screenshot: 'only-on-failure' } }],
  reporter: [['list'], ['json', { outputFile: 'results.json' }]] as [string, unknown?][],
};
