import { defineConfig } from '@playwright/test';
import { existsSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { fileURLToPath } from 'node:url';
export const projectRoot = fileURLToPath(new URL('../../', import.meta.url));
const executablePath = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || ['/usr/bin/thorium-browser', '/usr/bin/chromium', '/usr/bin/google-chrome'].find(path => existsSync(path));
export default defineConfig({
  testDir: '../../tests/ui', outputDir: '../../artifacts/tests/ui', fullyParallel: true, workers: Number(process.env.UI_WORKERS) || Math.max(1, Math.floor(availableParallelism() / 2)), timeout: 30000,
  // A trace costs a quarter of the time, so only a test that failed is run again with one; it is then listed as flaky.
  retries: 1, expect: { timeout: 5000 }, reporter: 'list',
  // Pictures of the screens check nothing: SS_SCREENS=1 npm run test:ui -- -g capture
  ...(process.env.SS_SCREENS ? {} : { grepInvert: /capture |record motion/ }),
  use: {
    baseURL: 'http://127.0.0.1:5174', viewport: { width: 412, height: 915 },
    deviceScaleFactor: process.env.SS_SCREENS ? 2 : 1, isMobile: true, hasTouch: true,
    launchOptions: { executablePath, args: ['--no-sandbox'] }, trace: 'on-first-retry',
  },
  webServer: { command: 'node scripts/build/test-app.mjs', cwd: projectRoot, url: 'http://127.0.0.1:5174', reuseExistingServer: false },
});
