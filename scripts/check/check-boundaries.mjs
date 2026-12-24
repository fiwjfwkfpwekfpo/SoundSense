import { readdir, readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { resolve, relative } from 'node:path';
const root = fileURLToPath(new URL('../../', import.meta.url));
// Each control has one implementation (see docs/UI.md).
const controls = [
  { found: /role="switch"/, name: 'a switch', files: ['Switch', 'SwitchRow'] },
  { found: /type="range"/, name: 'a slider', files: ['Slider', 'VolumeControl'] },
  { found: /<button[^>]*class="[^"]*\bicon-button\b/, name: 'an icon button', files: ['IconButton'] },
  { found: /<button[^>]*class="[^"]*\btext-action\b/, name: 'a text button', files: ['Button'] },
  { found: /<button[^>]*class="chip\b/, name: 'a chip', files: ['Chip'] },
];
const violations = [];
async function scan(directory) {
  for (const item of await readdir(directory, { withFileTypes: true })) {
    const path = resolve(directory, item.name);
    if (item.isDirectory()) await scan(path);
    else if (/\.(svelte|ts)$/.test(path)) {
      const name = relative(root, path);
      const source = await readFile(path, 'utf8');
      if (!name.startsWith('src/mock/') && name !== 'src/main.ts' && /(?:from\s*|import\s*\()["'][^"']*\bmock\//.test(source)) violations.push(`${name}: mock import outside composition root`);
      if (name.endsWith('.svelte')) for (const control of controls) if (control.found.test(source) && !control.files.some(file => path.endsWith(`/${file}.svelte`))) violations.push(`${name}: ${control.name} of its own, use the shared component`);
      if (name.startsWith('src/core/') && /(?:from\s*|import\s*\(?\s*)["'][^"']*\bui\//.test(source)) violations.push(`${name}: core depends on UI`);
    }
  }
}
await scan(resolve(root, 'src'));
if (violations.length) { console.error(violations.join('\n')); process.exitCode = 1; }
else console.log('Architecture: UI and core are independent of mock implementations, controls are shared.');
