import { app, BrowserWindow, clipboard, ipcMain, Menu, nativeImage, net, protocol, screen, session, shell, Tray, utilityProcess } from 'electron';
import { existsSync } from 'node:fs';
import { hostname } from 'node:os';
import { readFile } from 'node:fs/promises';
import { join, normalize, relative, isAbsolute, extname, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { appPaths } from './storage/paths.mjs';
import { createStateStore } from './storage/state.mjs';
import { createSecrets } from './storage/secrets.mjs';
import { createWindowState } from './storage/window-state.mjs';
import { createHttp } from './system/http.mjs';
import { createFiles } from './storage/files.mjs';
import { mediaHandler } from './media/media.mjs';
import { createWaveforms, streamBytes } from './media/waveform.mjs';
import { createMusicCache } from './media/music-cache.mjs';
import { createDj } from './media/dj/dj.mjs';
import { integrate, unintegrate } from './system/integration.mjs';
import { linkCaches } from './storage/caches.mjs';
import { createUpdater } from './system/updater.mjs';
/*
 * SoundSense desktop (Electron). The window runs the same Svelte app as Android; this process
 * only provides what a browser page cannot do itself: files on disk, network without CORS,
 * the keyring, the system dialogs. Everything is exposed through desktop/preload.cjs.
 */
const here = dirname(fileURLToPath(import.meta.url));
const DEV_URL = process.env.SS_DEV_URL;                      // set by `npm run desktop` (Vite dev server)
const WEB_ROOT = process.env.SS_WEB_ROOT ?? join(here, 'web');   // the packaged app keeps the web build next to main.mjs
const ICON = [join(here, 'icon.png'), join(here, '..', 'assets', 'branding', 'SoundSense.png')].find(path => existsSync(path));
const ORIGIN = 'app://soundsense';
const log = process.env.SS_DESKTOP_LOG ? (...args) => console.log('[desktop]', ...args) : () => {};

// Folders must be set before anything touches userData (SPEC §15). Chromium storage
// (localStorage, IndexedDB) is app data. Electron ignores --disk-cache-dir and the 'cache' path, so on Linux
// Chromium's cache folders inside data/chromium are links into the cache folder (desktop/storage/caches.mjs).
const paths = appPaths();
app.setName('SoundSense');
app.setPath('userData', join(paths.data, 'chromium'));
app.setPath('sessionData', join(paths.data, 'chromium'));
app.setPath('crashDumps', join(paths.cache, 'crashes'));
app.setAppLogsPath(join(paths.data, 'logs'));
if (process.platform === 'linux' || process.platform === 'win32') { try { linkCaches(join(paths.data, 'chromium'), join(paths.cache, 'chromium')); } catch (error) { log('cache folders stay in the data folder', error); } }
app.commandLine.appendSwitch('disk-cache-size', String(64 * 1024 * 1024));
// Some CDNs reject unknown clients; the window identifies as plain Chromium.
app.userAgentFallback = app.userAgentFallback.replace(/\s(SoundSense|soundsense|Electron)\/\S+/g, '');
if (process.platform === 'linux') app.setDesktopName('soundsense.desktop');

// Menu entry and icons for the AppImage (desktop/system/integration.mjs). Flags: `--integrate` forces it
// and exits, `--remove-integration` removes what it wrote and exits; SS_NO_INTEGRATION=1 turns the automatic step off.
const iconsFolder = join(here, 'icons');
if (process.platform === 'linux') {
  const flags = process.argv.slice(1);
  if (flags.includes('--remove-integration')) { const { removed } = unintegrate(); console.log(removed.length ? `Removed:\n${removed.join('\n')}` : 'Nothing to remove.'); process.exit(0); }
  if (flags.includes('--integrate')) {
    const { changed, skipped } = integrate({ appImage: process.env.APPIMAGE, iconsFolder, version: app.getVersion(), force: true });
    console.log(skipped === 'not-appimage' ? 'Run this from the AppImage file.' : skipped ? `Skipped: ${skipped}` : changed.length ? `Written:\n${changed.join('\n')}` : 'Already up to date.');
    process.exit(0);
  }
}

if (!app.requestSingleInstanceLock()) { app.quit(); process.exit(0); }
if (process.platform === 'linux' && process.env.APPIMAGE && !process.env.SS_NO_INTEGRATION) {
  try { const result = integrate({ appImage: process.env.APPIMAGE, iconsFolder, version: app.getVersion() }); log('integration', result); } catch (error) { log('integration failed', error); }
}

protocol.registerSchemesAsPrivileged([
  { scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true, codeCache: true } },
  { scheme: 'ss-media', privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true, bypassCSP: true } },
]);

const state = createStateStore(paths), secrets = createSecrets(paths), http = createHttp();
let window;
const files = createFiles(paths, () => window, options => /^https:/.test(options.uri)
  ? streamBytes(options.uri, options.headers, AbortSignal.timeout(180000)) : music.bytes(options.id));
// Windows: only the installed build updates itself; the portable one (electron-builder sets PORTABLE_EXECUTABLE_FILE) does not.
const updater = createUpdater({ cache: paths.cache, appImage: process.platform === 'linux' ? process.env.APPIMAGE : undefined, windowsInstall: process.platform === 'win32' && app.isPackaged && !process.env.PORTABLE_EXECUTABLE_FILE, fetch: (url, options) => net.fetch(url, options), onProgress: value => window?.webContents.send('updates:progress', value), quit: () => app.quit() });
// Listened and downloaded tracks: <cache>/tracks (desktop/media/music-cache.mjs).
const music = createMusicCache({ directory: join(paths.cache, 'tracks'), fetch: (url, options) => net.fetch(url, options), onChange: value => window?.webContents.send('cache:change', value) });
const waves = createWaveforms(paths, value => window?.webContents.send('waves:progress', value), music);
// Beat-matched transitions (desktop/media/dj): the analysis runs in its own process.
const dj = createDj({ paths, music, fetch: (url, options) => net.fetch(url, options), fork: file => utilityProcess.fork(file, [], { serviceName: 'SoundSense analysis', stdio: 'ignore' }), onChange: value => window?.webContents.send('dj:change', value) });
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.woff2': 'font/woff2', '.wasm': 'application/wasm', '.txt': 'text/plain; charset=utf-8', '.ico': 'image/x-icon' };

/** app://soundsense/… serves the built web app; unknown paths fall back to index.html. */
async function serveApp(request) {
  const url = new URL(request.url);
  if (url.host !== 'soundsense') return new Response('Not found', { status: 404 });
  let path = normalize(join(WEB_ROOT, decodeURIComponent(url.pathname)));
  const rel = relative(WEB_ROOT, path);
  if (rel.startsWith('..') || isAbsolute(rel)) return new Response('Forbidden', { status: 403 });
  if (!extname(path)) path = join(WEB_ROOT, 'index.html');
  try {
    const body = await readFile(path);
    return new Response(body, { headers: { 'Content-Type': TYPES[extname(path).toLowerCase()] ?? 'application/octet-stream', 'Cache-Control': 'no-cache' } });
  } catch { return new Response('Not found', { status: 404 }); }
}

// Node's URL reports origin "null" for custom schemes, so the app origin is compared by parts.
const ownPage = input => { try { const url = new URL(input); return url.protocol === 'app:' && url.host === 'soundsense' || !!DEV_URL && url.origin === new URL(DEV_URL).origin; } catch { return false; } };
const trusted = frame => ownPage(frame?.url ?? '');
function handle(channel, fn) {
  ipcMain.handle(channel, (event, ...args) => { if (!trusted(event.senderFrame)) throw new Error('Untrusted sender'); return fn(...args); });
}
const AUTH_HOSTS = new Set(['oauth.yandex.ru', 'oauth.yandex.com']);
function authorizationPage(input) {
  const url = new URL(input);
  const allowed = AUTH_HOSTS.has(url.hostname) || url.hostname === 'ya.ru' && /^\/device\/?$/.test(url.pathname);
  if (url.protocol !== 'https:' || !allowed || url.username || url.password || url.port && url.port !== '443') throw new Error('Invalid authorization page');
  return url.href;
}

function registerIpc() {
  handle('state:read', () => state.read());
  handle('state:write', (key, value) => state.write(key, value));
  handle('state:remove', key => state.remove(key));
  handle('http:request', (id, options) => http.request(id, options));
  handle('http:cancel', id => http.cancel(id));
  handle('secrets:read', async name => ({ value: await secrets.read(name) }));
  handle('secrets:write', async (name, value) => { await secrets.write(name, value); return {}; });
  handle('secrets:encrypted', () => secrets.encrypted());
  handle('secrets:remove', name => secrets.remove(name));
  handle('accounts:open', url => shell.openExternal(authorizationPage(url)));
  handle('files:pickAudio', kind => files.pickAudio(kind === 'folder' ? 'folder' : 'files'));
  handle('files:readAudioMetadata', file => files.readAudioMetadata(file));
  handle('files:exportTrack', options => files.exportTrack(options));
  handle('files:saveJson', (filename, text) => files.saveJson(String(filename), String(text)));
  handle('clipboard:read', () => clipboard.readText());
  ipcMain.on('app:hostname', event => { event.returnValue = trusted(event.senderFrame) ? hostname().slice(0, 40) : ''; });
  handle('waves:read', options => waves.readWaveform(options ?? {}));
  handle('waves:readStream', options => waves.readStreamWaveform(options ?? {}));
  handle('waves:register', (id, uri, headers, provider) => { waves.registerStream(id, uri, headers); void music.note(id, uri, headers, provider).catch(() => {}); });
  handle('cache:snapshot', () => music.snapshot());
  handle('cache:configure', options => music.configure(options ?? {}));
  handle('cache:keep', id => music.keep(id));
  handle('cache:download', options => music.download(options ?? {}));
  handle('cache:remove', options => music.remove(options ?? {}));
  handle('cache:clear', () => music.clear());
  handle('cache:preferred', ids => music.setPreferred(ids));
  handle('cache:source', id => music.source(id));
  if (dj.supported) {
    handle('dj:state', (light, check) => dj.state(light === true, check === true));
    handle('dj:download', light => dj.download(light === true));
    handle('dj:cancel', () => dj.cancel());
    handle('dj:remove', () => dj.remove());
    handle('dj:known', ids => dj.known(Array.isArray(ids) ? ids : []));
    handle('dj:profile', (id, vocals) => dj.profile(id, vocals));
  }
  ipcMain.on('dj:supported', event => { event.returnValue = trusted(event.senderFrame) && dj.supported; });
  handle('waves:cancel', key => waves.cancel(key));
  handle('waves:stats', () => waves.stats());
  handle('waves:clear', () => waves.clear());
  handle('waves:limit', bytes => waves.setLimit(bytes));
  ipcMain.on('updates:available', event => { event.returnValue = trusted(event.senderFrame) && updater.available(); });
  handle('updates:download', (id, artifact) => updater.download(String(id), artifact));
  handle('updates:cancel', id => updater.cancel(String(id)));
  handle('updates:install', token => updater.install(String(token)));
  // Own title bar (the window is frameless): drag strip and buttons live in the page.
  ipcMain.on('window:control', (event, command) => {
    if (!trusted(event.senderFrame) || !window) return;
    if (command === 'minimize') window.minimize();
    else if (command === 'maximize') { if (window.isMaximized()) window.unmaximize(); else window.maximize(); }
    else if (command === 'close') window.close();
  });
  // The page answers a close request (see window.on('close')): hide to the tray or quit for real.
  ipcMain.on('window:close-handled', event => { if (trusted(event.senderFrame)) closeHandled = true; });
  ipcMain.on('window:hide', (event, labels) => { if (trusted(event.senderFrame)) hideToTray(labels); });
  ipcMain.on('window:quit', event => { if (trusted(event.senderFrame)) quit(); });
  ipcMain.on('window:maximized', event => { event.returnValue = trusted(event.senderFrame) && !!window?.isMaximized(); });
  // The window asks to be closed for real after it has written pending state.
  ipcMain.on('window:flushed', event => { if (trusted(event.senderFrame)) void state.flush().finally(() => { log('state flushed, closing'); closing = true; window?.close(); }); });
}

let closing = false, quitting = false, closeHandled = false, tray;
/** Close for real: pending state is written first (window:flush), then the window and the app close. */
function quit() { quitting = true; if (window) window.close(); else app.quit(); }
function showWindow() {
  tray?.destroy(); tray = undefined;
  if (!window) return;
  if (window.isMinimized()) window.restore();
  window.show(); window.focus();
}
/**
 * "Minimise to tray": the window is hidden and playback goes on. The tray icon (where the desktop has a tray)
 * brings it back; starting the app again does the same (second-instance), so a desktop without a tray is fine too.
 */
function hideToTray(labels) {
  if (!window) return;
  const text = (value, fallback) => typeof value === 'string' && value.length && value.length <= 80 ? value : fallback;
  if (!tray && ICON) {
    try {
      tray = new Tray(nativeImage.createFromPath(ICON).resize({ width: process.platform === 'win32' ? 16 : 22 }));
      tray.setToolTip('SoundSense');
      tray.setContextMenu(Menu.buildFromTemplate([
        { label: text(labels?.show, 'Show SoundSense'), click: showWindow },
        { type: 'separator' },
        { label: text(labels?.quit, 'Quit'), click: quit },
      ]));
      tray.on('click', showWindow);
    } catch (error) { log('tray unavailable', error); tray = undefined; }
  }
  window.hide();
}
/** A page that crashed is opened again; one that keeps crashing is left alone. */
let crashedAt = 0;
function pageGone({ reason }) {
  if (reason === 'clean-exit' || closing || quitting) return;
  log('page gone', reason); const again = Date.now() - crashedAt < 60_000; crashedAt = Date.now();
  if (!again) window?.webContents.reload();
}
function createWindow() {
  const placement = createWindowState(paths, () => screen.getAllDisplays().map(display => display.workArea));
  window = new BrowserWindow({
    ...placement.bounds(),
    // Small minimums: a tiling compositor (Hyprland) ignores them, and Chromium then lays the page out
    // at the minimum size and crops it — the bottom (player bar, controls) disappears.
    minWidth: 320, minHeight: 360,
    backgroundColor: '#101010', title: 'SoundSense', show: false, autoHideMenuBar: true, frame: false,
    ...(ICON ? { icon: ICON } : {}),
    webPreferences: { preload: join(here, 'preload.cjs'), contextIsolation: true, sandbox: true, nodeIntegration: false, spellcheck: false,
      // Crossfades and track changes are driven by timers in the window; a hidden or
      // minimised window must keep them running at full rate.
      backgroundThrottling: false },
  });
  window.setMenu(null); placement.follow(window);
  window.webContents.on('render-process-gone', (_event, details) => pageGone(details));
  window.once('ready-to-show', () => window.show());
  // Navigation stays inside the app; links to the web open in the system browser.
  window.webContents.setWindowOpenHandler(({ url }) => { if (/^https:\/\//.test(url)) void shell.openExternal(url); return { action: 'deny' }; });
  window.webContents.on('will-navigate', (event, url) => { if (!ownPage(url)) event.preventDefault(); });
  window.on('close', event => {
    if (closing) return;
    event.preventDefault();
    if (!quitting) {
      // The page decides (ask, hide to the tray or quit, per settings). A page that does not answer quickly
      // (frozen, or an old build without the handler) does not keep the window open: it closes as before.
      closeHandled = false; window.webContents.send('window:close-request');
      setTimeout(() => { if (!closeHandled && !quitting) quit(); }, 1500);
      return;
    }
    log('close requested, flushing'); window.webContents.send('window:flush');
    setTimeout(() => { closing = true; window?.close(); }, 2500); // A frozen window must not keep the app open.
  });
  window.on('closed', () => { window = undefined; });
  for (const name of ['maximize', 'unmaximize', 'enter-full-screen', 'leave-full-screen']) window.on(name, () => window?.webContents.send('window:maximized', window.isMaximized() || window.isFullScreen()));
  void window.loadURL(DEV_URL ?? `${ORIGIN}/`);
}

function configureSession() {
  const web = session.defaultSession;
  web.setPermissionRequestHandler((_contents, permission, callback) => callback(['clipboard-sanitized-write', 'media', 'fullscreen'].includes(permission)));
  // Streams, covers and HLS segments are read by <audio>/<img>/XHR in the window. Native
  // clients do not send an Origin, and cover colours need readable (CORS) images, so the
  // window's origin is removed from requests and the responses are made readable to it.
  web.webRequest.onBeforeSendHeaders({ urls: ['https://*/*'] }, (details, callback) => {
    const headers = { ...details.requestHeaders }; delete headers.Origin; delete headers.Referer; callback({ requestHeaders: headers });
  });
  web.webRequest.onHeadersReceived({ urls: ['https://*/*'] }, (details, callback) => {
    const headers = Object.fromEntries(Object.entries(details.responseHeaders ?? {}).filter(([key]) => !/^access-control-allow-(origin|credentials)$/i.test(key)));
    headers['Access-Control-Allow-Origin'] = ['*'];
    callback({ responseHeaders: headers });
  });
  protocol.handle('app', serveApp);
  protocol.handle('ss-media', mediaHandler(paths, music));
}

app.on('second-instance', showWindow);
app.on('before-quit', () => { quitting = true; });
app.on('window-all-closed', () => app.quit());
// Logout / `kill`: close the window the normal way, so pending state is written first.
for (const signal of ['SIGTERM', 'SIGINT', 'SIGHUP']) process.on(signal, quit);
app.whenReady().then(async () => {
  await state.cleanup();
  configureSession(); registerIpc(); createWindow();
});
