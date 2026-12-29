import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { generateReleaseNotes } from '../release/release-notes.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
const [command = 'build', ...options] = process.argv.slice(2), args = options.filter(option => option !== '--if-needed');
if (options.includes('--if-needed') && process.env.SS_WEB_READY) process.exit(0);
if (!['dev', 'build', 'preview'].includes(command)) throw new Error('Usage: node scripts/build/web.mjs dev|build|preview [Vite options]');
if (command !== 'preview') {
  generateReleaseNotes();
  await import('./prepare-assets.mjs');
}
const result = spawnSync(process.execPath, [
  'node_modules/vite/bin/vite.js', ...(command === 'dev' ? [] : [command]),
  '--config', 'config/vite.config.ts',
  ...(command === 'build' ? [] : ['--host', '127.0.0.1']), ...args,
], { cwd: root, stdio: 'inherit' });
if (result.status !== 0) process.exit(result.status ?? 1);
