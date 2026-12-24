import { devices } from '@playwright/test';
import base from './playwright.config';

const webkit = process.env.ENGINE === 'webkit';
export default {
  ...base,
  workers: 1,
  timeout: 240_000,
  expect: { timeout: 40_000 },
  projects: [{ name: process.env.ENGINE, use: { ...devices[webkit ? 'Desktop Safari' : 'Desktop Chrome'] } }],
  reporter: [['list']] as [string, unknown?][],
};
