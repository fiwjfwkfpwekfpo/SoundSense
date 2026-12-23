import { readFileSync } from 'node:fs';
import { releaseVersionCode } from '../release/release.mjs';
import app from '../../config/app.json' with { type: 'json' };
import packageManifest from '../../package.json' with { type: 'json' };

const read = path => readFileSync(new URL('../../dist/' + path, import.meta.url), 'utf8');
const metadata = JSON.parse(read('release.json'));
if (metadata.appId !== app.appId || metadata.version !== packageManifest.version || metadata.versionCode !== releaseVersionCode(packageManifest.versionCode)) throw new Error('Wrong release metadata');

const manifest = JSON.parse(read('.vite/manifest.json'));
const entry = manifest['index.html'];
if (!entry?.isEntry) throw new Error('Missing application entry in the Vite manifest');
const initialChunks = new Set();
function collectInitialChunk(key) {
  const chunk = manifest[key];
  if (initialChunks.has(chunk.file)) return;
  initialChunks.add(chunk.file);
  for (const imported of chunk.imports ?? []) collectInitialChunk(imported);
}
collectInitialChunk('index.html');
const optional = [
  'src/debug/runtime.ts', 'src/debug/diagnostics.ts', 'src/debug/Diagnostics.svelte',
  'src/debug/profiler.svelte.ts', 'src/debug/trace.svelte.ts', 'src/debug/TraceHud.svelte',
  'src/core/plugins/host.ts', 'src/core/plugins/catalog.ts', 'src/ui/screens/settings/Plugins.svelte',
];
for (const key of optional) {
  const chunk = manifest[key];
  if (!chunk?.isDynamicEntry || initialChunks.has(chunk.file)) throw new Error(`${key} must remain a lazy entry outside the initial bundle`);
}
console.log('Verified release identity and lazy debug and plugin entries');
