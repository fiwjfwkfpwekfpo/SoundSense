#!/usr/bin/env node
/** Every check in one command: npm run verify, or npm run verify -- --fast for types, lint and unit tests only. */
import { pathToFileURL } from 'node:url';
import { runJobs } from './jobs.mjs';

const directory = 'artifacts/tests/logs';
export async function verify({ fast = false } = {}) {
  const started = Date.now();
  await runJobs([['Types', 'check'], ['Lint', 'lint'], ['Unit tests', 'test'], ...(fast ? [] : [['Web build', 'build']])], { directory });
  if (!fast) {
    // The sound is recorded in real time, so nothing heavy runs next to it.
    await runJobs([['Interface', 'test:ui']], { directory, tail: 80 });
    await runJobs([['Production bundle', 'test:build'], ['Android service', 'test:android'], ['Desktop build', 'desktop:app']], { directory, env: { SS_WEB_READY: '1', SS_NO_LAUNCH: '1' } });
    await runJobs([['Desktop sound', 'test:desktop']], { directory, env: { SS_APP_READY: '1' } });
  }
  console.log(`All checks passed in ${Math.round((Date.now() - started) / 1000)} s`);
}
if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  try { await verify({ fast: process.argv.includes('--fast') }); } catch (error) { console.error(`\n✘ ${error.message}`); process.exit(1); }
}
