import { defineConfig } from '@playwright/test'
import base from '../../playwright.config'

export default defineConfig({ ...base, testDir: '.', workers: 1,
  webServer: process.env.PLAYWRIGHT_BASE_URL ? undefined : {
    command: 'npm run dev -- --host 127.0.0.1 --port 4173 --strictPort',
    cwd: process.cwd(), url: 'http://127.0.0.1:4173', reuseExistingServer: !process.env.CI,
  },
})
