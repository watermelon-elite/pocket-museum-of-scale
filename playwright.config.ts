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
    // Browser tests intercept the API. Avoid starting real museum curation.
    command: 'python3 -m http.server 4186 --bind 127.0.0.1 --directory dist',
    url: baseURL, timeout: 120_000,
  },
})
