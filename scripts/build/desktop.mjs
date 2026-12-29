import { spawn, spawnSync } from 'node:child_process';
import { access, chmod, cp, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { homedir } from 'node:os';
import { dirname, resolve } from 'node:path';
/*
 * Desktop (Electron) builds. Everything stays inside the project folder:
 *   npm run desktop               Vite dev server + Electron window
 *   npm run desktop:app           build web + desktop process, run it unpacked (artifacts/desktop/app)
 *   npm run desktop:appimage      the same, packed as AppImage in artifacts/desktop/
 *   npm run desktop:install       an alpha AppImage put in place of the installed one (SS_INSTALL_PATH, ~/.local/bin by default)
 * Electron and electron-builder caches live in .toolchain/, not in ~/.cache.
 */
const root = fileURLToPath(new URL('../../', import.meta.url));
const [command = 'dev', ...options] = process.argv.slice(2), args = options.filter(option => option !== '--if-needed');
// For the tests: the unpacked app without a start, unless it has just been built.
if (options.includes('--if-needed')) { if (process.env.SS_APP_READY) process.exit(0); process.env.SS_NO_LAUNCH = '1'; }
if (!['dev', 'app', 'appimage', 'install', 'win'].includes(command) || args.length) throw new Error('Usage: node scripts/build/desktop.mjs dev|app|appimage|install|win');
if (command === 'install') process.env.SS_LABEL ||= 'alpha';
const manifest = JSON.parse(await readFile(resolve(root, 'package.json'), 'utf8'));
if (process.env.SS_LABEL) manifest.version += `-${process.env.SS_LABEL}`;
const toolchain = resolve(root, '.toolchain');
const target = command === 'win' ? 'win32' : ['appimage', 'install'].includes(command) ? 'linux' : process.platform;
const windows = target === 'win32';
const electronDist = target === process.platform && (!windows || process.arch === 'x64') ? resolve(root, 'node_modules/electron/dist') : resolve(toolchain, `electron-${target}-x64`);
const electron = resolve(electronDist, windows ? 'electron.exe' : 'electron');
const ffmpeg = resolve(toolchain, windows ? 'ffmpeg-win32-x64/ffmpeg.exe' : 'ffmpeg/ffmpeg');
const env = { ...process.env, SS_FFMPEG: ffmpeg, SS_ONNX: resolve(toolchain, `onnx-${target}`), ELECTRON_CACHE: resolve(toolchain, 'electron-cache'), ELECTRON_BUILDER_CACHE: resolve(toolchain, 'electron-builder-cache') };
function run(file, args, options = {}) {
  const result = spawnSync(file, args, { cwd: root, env, stdio: 'inherit', ...options });
  if (result.status !== 0) process.exit(result.status ?? 1);
}
// Does nothing when the unpacked Electron already matches package.json.
run(process.execPath, ['scripts/setup/setup-desktop.mjs', target]);
// Waveforms need the bundled static ffmpeg (built once into .toolchain/ffmpeg).
run(process.execPath, ['scripts/build/build-ffmpeg.mjs', target]);
// The DJ mode runs its networks on ONNX Runtime.
run(process.execPath, ['scripts/setup/setup-onnx.mjs', target]);

if (command === 'dev') {
  const url = 'http://127.0.0.1:5173/';
  const vite = spawn(process.execPath, ['scripts/build/web.mjs', 'dev'], { cwd: root, env, stdio: 'inherit' });
  // Wait for the dev server, then open the window on it.
  for (let attempt = 0; ; attempt++) {
    try { if ((await fetch(url)).ok) break; } catch { /* Not up yet. */ }
    if (attempt > 120 || vite.exitCode !== null) { vite.kill(); throw new Error('Vite dev server did not start'); }
    await new Promise(done => setTimeout(done, 500));
  }
  const app = spawn(electron, [resolve(root, 'desktop/main.mjs')], { cwd: root, env: { ...env, SS_DEV_URL: url }, stdio: 'inherit' });
  const stop = () => { app.kill(); vite.kill(); };
  process.on('SIGINT', stop); process.on('SIGTERM', stop);
  app.on('exit', code => { vite.kill(); process.exit(code ?? 0); });
} else {
  const out = resolve(root, 'artifacts/desktop'), app = resolve(out, command === 'win' ? 'windows-x64/app' : 'app');
  if (!process.env.SS_WEB_READY) run(process.execPath, ['scripts/build/web.mjs', 'build']);
  await rm(app, { recursive: true, force: true }); await mkdir(app, { recursive: true });
  run(process.execPath, ['node_modules/vite/bin/vite.js', 'build', '--config', 'config/vite.desktop.config.ts', '--logLevel', 'warn'], { env: { ...env, SS_DESKTOP_OUT: app } });
  await cp(resolve(root, 'desktop/preload.cjs'), resolve(app, 'preload.cjs'));
  await cp(resolve(root, 'assets/branding/icons/512x512.png'), resolve(app, 'icon.png'));
  await cp(resolve(root, 'assets/branding/icons'), resolve(app, 'icons'), { recursive: true }); // copied to ~/.local/share/icons on first start
  const web = resolve(root, 'dist');
  await cp(web, resolve(app, 'web'), { recursive: true, filter: source => source !== resolve(web, '.vite') });
  // Emoji in track titles: Linux systems often have no emoji font, so the app carries its own.
  // The whole file is used: its per-range slices have only SVG glyphs, which Chromium does not draw.
  const emoji = resolve(root, 'node_modules/@fontsource/noto-color-emoji'), fonts = resolve(app, 'web/fonts');
  await mkdir(fonts, { recursive: true });
  await cp(resolve(emoji, 'files/noto-color-emoji-emoji-400-normal.woff2'), resolve(fonts, 'emoji.woff2'));
  await writeFile(resolve(fonts, 'emoji.css'), "@font-face { font-family: 'Noto Color Emoji'; font-display: swap; src: url(emoji.woff2) format('woff2'); }\n");
  await cp(resolve(emoji, 'LICENSE'), resolve(app, 'web/licenses/noto-color-emoji.txt'));
  const page = resolve(app, 'web/index.html');
  await writeFile(page, (await readFile(page, 'utf8')).replace('</head>', '  <link rel="stylesheet" href="/fonts/emoji.css">\n</head>'));
  await writeFile(resolve(app, 'package.json'), JSON.stringify({ name: 'soundsense', productName: 'SoundSense', version: manifest.version, description: manifest.description, main: 'main.mjs', desktopName: 'soundsense.desktop', author: 'SoundSense', license: 'UNLICENSED' }, null, 2) + '\n');
  if (command === 'app') { if (!process.env.SS_NO_LAUNCH) run(electron, [app]); }
  else {
    const output = command === 'win' ? resolve(out, 'windows-x64') : out;
    // Builder downloads CommonJS helpers inside this ES-module project.
    await mkdir(env.ELECTRON_BUILDER_CACHE, { recursive: true });
    await writeFile(resolve(env.ELECTRON_BUILDER_CACHE, 'package.json'), '{"type":"commonjs"}\n');
    const electronVersion = JSON.parse(await readFile(resolve(root, 'node_modules/electron/package.json'), 'utf8')).version;
    const builder = (format, dir, extra) => new Promise((done, failed) => {
      const child = spawn(process.execPath, ['node_modules/electron-builder/cli.js', ...format, '--x64', '--publish', 'never', '--config', 'config/electron-builder.json',
        `-c.directories.app=${app}`, `-c.directories.output=${dir}`, `-c.electronDist=${electronDist}`, `-c.electronVersion=${electronVersion}`, ...extra], { cwd: root, env, stdio: 'inherit' });
      child.on('close', code => code === 0 ? done() : failed(new Error(`electron-builder exited with ${code}`)));
    });
    if (command === 'win') {
      // The installer and the portable build each compress the whole app: build them side by side.
      const portable = resolve(output, 'portable');
      await Promise.all([
        builder(['--win', 'nsis'], output, [`-c.nsis.artifactName=SoundSense-\${version}-windows-x64-setup.exe`]),
        builder(['--win', 'portable'], portable, [`-c.portable.artifactName=SoundSense-\${version}-windows-x64-portable.exe`]),
      ]);
      const name = `SoundSense-${manifest.version}-windows-x64-portable.exe`;
      await rename(resolve(portable, name), resolve(output, name));
      await rm(portable, { recursive: true, force: true });
    } else await builder(['--linux', 'AppImage'], output, [`-c.artifactName=SoundSense-\${version}-\${arch}.\${ext}`]);
    await rm(resolve(output, 'builder-debug.yml'), { force: true });
    // The packager leaves out node_modules folders without a word.
    await access(resolve(output, windows ? 'win-unpacked' : 'linux-unpacked', 'resources/onnx/node_modules/onnxruntime-node/package.json'));
    if (command === 'install') {
      const built = resolve(output, `SoundSense-${manifest.version}-x86_64.AppImage`), target = process.env.SS_INSTALL_PATH || resolve(homedir(), '.local/bin/SoundSense.AppImage');
      // A running app keeps the old file open, so the new one takes its place by a rename.
      await mkdir(dirname(target), { recursive: true }); await cp(built, `${target}.new`); await chmod(`${target}.new`, 0o755); await rename(`${target}.new`, target); await rm(built);
      console.log(`SoundSense ${manifest.version} is installed in ${target}. Restart the app.`);
    } else console.log(`Desktop packages are in ${output}`);
  }
}
