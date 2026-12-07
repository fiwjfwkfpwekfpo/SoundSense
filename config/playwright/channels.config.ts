import { defineConfig } from '@playwright/test';
import base, { projectRoot } from './ui.config';

export default defineConfig({
  ...base,
  testDir: '../../tests/channels', outputDir: '../../artifacts/tests/build',
  use: { ...base.use, baseURL: 'http://127.0.0.1:4174', trace: 'retain-on-failure' },
  webServer: { command: 'npm run preview -- --port 4174', cwd: projectRoot, url: 'http://127.0.0.1:4174', reuseExistingServer: false },
});
