import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { defineConfig } from '../../../web/node_modules/@playwright/test/index.mjs'

const here = path.dirname(fileURLToPath(import.meta.url))
const web = path.resolve(here, '../../../web')
process.env.EASYSPEAK_SCREENSHOT_DIR = path.join(here, 'release-checks')

export default defineConfig({
  testDir: path.join(web, 'tests'),
  outputDir: path.join(here, 'release-checks/test-results'),
  workers: 1,
  timeout: 45000,
  reporter: 'list',
  use: {
    baseURL: 'http://127.0.0.1:5196',
    serviceWorkers: 'block',
    timezoneId: 'Asia/Shanghai',
    launchOptions: { channel: 'chrome' },
    screenshot: 'only-on-failure',
    trace: 'retain-on-failure',
  },
  webServer: {
    command: 'npm run dev -- --host 127.0.0.1 --port 5196 --strictPort',
    cwd: web,
    url: 'http://127.0.0.1:5196',
    reuseExistingServer: false,
  },
})
