import { defineConfig } from '@playwright/test';

/** The unpacked desktop build, started without a window and with its own folders. */
export default defineConfig({ testDir: '../../tests/desktop', outputDir: '../../artifacts/tests/desktop', workers: 1, timeout: 90000, reporter: 'list' });
