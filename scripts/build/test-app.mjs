/** Builds the app for the interface tests when its sources are newer than the last build, and serves it. */
import { readdirSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build, preview } from 'vite';
import { generateReleaseNotes } from '../release/release-notes.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url)), configFile = join(root, 'config/vite.test.config.ts'), stamp = join(root, 'artifacts/tests/app/built');
process.env.NODE_ENV = 'development'; process.chdir(root);
/** SoundSense.png is copied anew by every script that needs it. */
const newest = path => { const info = statSync(path); return info.isDirectory() ? readdirSync(path).filter(name => name !== 'SoundSense.png').reduce((time, name) => Math.max(time, newest(join(path, name))), info.mtimeMs) : info.mtimeMs; };
const time = path => { try { return statSync(path).mtimeMs; } catch { return 0; } };

generateReleaseNotes();
await import('./prepare-assets.mjs');
const started = new Date();
if (Math.max(...['src', 'public', 'config', 'index.html', 'package.json', 'package-lock.json'].map(newest)) > time(stamp)) {
  await build({ configFile, mode: 'development', logLevel: 'warn' });
  // Anything changed during the build is newer than its start.
  writeFileSync(stamp, ''); utimesSync(stamp, started, started);
}
await preview({ configFile, mode: 'development' });
