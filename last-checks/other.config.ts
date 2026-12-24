import { devices } from '@playwright/test';
import base from './playwright.config';

const webkit = process.env.ENGINE === 'webkit';
export default {
  ...base,
  projects: [{ name: process.env.ENGINE, use: { ...devices[webkit ? 'Desktop Safari' : 'Desktop Firefox'], viewport: { width: 1440, height: 900 } } }],
  reporter: [['list'], ['json', { outputFile: 'results.json' }]] as [string, unknown?][],
};
