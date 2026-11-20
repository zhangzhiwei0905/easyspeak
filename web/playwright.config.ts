import { defineConfig } from '@playwright/test'

const testOrigin = process.env.EASYSPEAK_TEST_ORIGIN

export default defineConfig({
  testDir: './tests',
  fullyParallel: false,
  workers: 1,
  timeout: 45000,
  reporter: 'list',
  use: {
    baseURL: testOrigin || 'http://127.0.0.1:5174',
    serviceWorkers: 'block',
    timezoneId: 'Asia/Shanghai',
    launchOptions: { channel: 'chrome' },
    screenshot: 'only-on-failure',
    trace: 'retain-on-failure',
  },
  webServer: testOrigin ? undefined : {
    command: 'EASYSPEAK_SPEAKING=1 npm run dev -- --host 127.0.0.1 --port 5174 --strictPort',
    url: 'http://127.0.0.1:5174',
    reuseExistingServer: true,
  },
})
