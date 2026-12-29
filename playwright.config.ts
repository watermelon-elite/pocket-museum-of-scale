import { defineConfig } from '@playwright/test'

const baseURL = 'http://127.0.0.1:4186'

export default defineConfig({
  testDir: './e2e',
  timeout: 100_000,
  expect: { timeout: 15_000 },
  workers: 1,
  reporter: 'line',
  use: {
    baseURL, channel: process.env.PLAYWRIGHT_CHANNEL || 'chrome', reducedMotion: 'reduce',
    viewport: { width: 1280, height: 800 },
  },
  webServer: {
    command: 'npm start', url: baseURL, timeout: 120_000,
    env: { PORT: '4186', MUSEUM_LIVE: '0', MUSEUM_STATE_DIR: 'test-results/publication' },
  },
})
