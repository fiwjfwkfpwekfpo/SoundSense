import { defineConfig } from '@playwright/test';
import { existsSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { fileURLToPath } from 'node:url';
export const projectRoot = fileURLToPath(new URL('../../', import.meta.url));
const executablePath = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || ['/usr/bin/thorium-browser', '/usr/bin/chromium', '/usr/bin/google-chrome'].find(path => existsSync(path));
export default defineConfig({
  testDir: '../../tests/ui', outputDir: '../../artifacts/tests/ui', fullyParallel: true, workers: Number(process.env.UI_WORKERS) || Math.max(1, Math.floor(availableParallelism() / 2)), timeout: 30000,
  expect: { timeout: 5000 }, reporter: 'list',
  use: {
    baseURL: 'http://127.0.0.1:5173', viewport: { width: 412, height: 915 },
    deviceScaleFactor: 2, isMobile: true, hasTouch: true,
    launchOptions: { executablePath, args: ['--no-sandbox'] }, trace: 'retain-on-failure',
  },
  webServer: { command: 'npm run dev', cwd: projectRoot, url: 'http://127.0.0.1:5173', reuseExistingServer: !process.env.CI },
});
