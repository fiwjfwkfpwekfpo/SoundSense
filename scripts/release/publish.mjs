#!/usr/bin/env node
/**
 * Release: checks → APK → signed manifest → `releases` branch of the GitHub repository → (the Telegram bot announces it).
 *
 *   node scripts/release/publish.mjs [--channel=stable|beta] [--skip-tests] [--skip-build]
 *                                    [--full-tests] [--skip-desktop] [--skip-windows] [--telegram] [--dry-run]
 *
 * The app looks at `<channel>.json` in the `releases` branch. If its versionCode is higher than the
 * installed one, the app downloads the APK listed there (size, SHA-256 and the Ed25519 signature
 * are checked on the device). The branch holds only the latest files of both channels and is
 * replaced by one commit on every release, so the repository does not grow with every APK.
 *
 * Version comes from package.json, release notes from src/core/release-notes.json. Empty notes for a platform
 * mean "no changes there": that platform is not built and keeps its previous build and version in the manifest,
 * so an Android-only release is not offered to the desktop app, and back.
 * Secrets (Telegram token, APK key) stay outside Git: .release/config.json and the local keystore.
 */
import { readFileSync, existsSync, mkdirSync, writeFileSync, statSync, copyFileSync, readdirSync, rmSync, mkdtempSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { basename, join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { channelVersionCode, releaseChannel } from '../lib/channels.mjs';
import { verifyApk } from './verify-apk.mjs';
import { makeGithub, refreshReleases } from './github-release.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
const args = new Set(process.argv.slice(2));
const dry = args.has('--dry-run');
const channel = releaseChannel([...args].find(arg => arg.startsWith('--channel='))?.slice('--channel='.length) ?? process.env.SS_CHANNEL ?? 'stable');
if (args.has('--help')) {
  console.log('Usage: npm run release:stable|release:beta -- [--dry-run] [--skip-tests] [--skip-build] [--full-tests] [--skip-desktop] [--skip-windows] [--telegram]');
  console.log('--dry-run builds, verifies and signs locally without pushing to the releases branch or posting to Telegram.');
  process.exit(0);
}
const REPO = 'fiwjfwkfpwekfpo/SoundSense', BRANCH = 'releases';
const TOKEN_FILE = join(root, '.release/github-token');
// With a token file (fine-grained, Contents: read and write) the branch is pushed over HTTPS; otherwise over SSH.
const REMOTE = process.env.SS_RELEASES_REMOTE ?? (existsSync(TOKEN_FILE) ? `https://github.com/${REPO}.git` : `git@github.com:${REPO}.git`);
const ORIGIN = `https://raw.githubusercontent.com/${REPO}/${BRANCH}`;
const CONFIG = join(root, '.release/config.json'), BUILDS = join(root, `artifacts/android/${channel.name}`);
const EXPECTED_CERT = process.env.SS_APK_CERT_SHA256 ?? '8f2c8e332938e36fbddbe1ba983ae3051a4f504a8bb0a257019f28a560bdf1f3';

const step = title => console.log(`\n▶ ${title}`);
const fail = message => { console.error(`\n✖ ${message}`); process.exit(1); };
function run(cmd, list, options = {}) {
  const result = spawnSync(cmd, list, { cwd: options.cwd ?? root, stdio: options.capture ? ['ignore', 'pipe', 'pipe'] : 'inherit', encoding: 'utf8', env: { ...process.env, ...options.env } });
  if (result.status !== 0 && !options.soft) fail(`${cmd} ${list.join(' ')} failed${options.capture ? `\n${result.stderr || result.stdout}` : ''}`);
  return options.soft ? result : result.stdout ?? '';
}

const config = existsSync(CONFIG) ? JSON.parse(readFileSync(CONFIG, 'utf8')) : {};
const via = config.proxy ? ['-x', config.proxy] : [];
const gitAuth = existsSync(TOKEN_FILE) ? ['-c', `http.extraheader=Authorization: Basic ${Buffer.from(`x-access-token:${readFileSync(TOKEN_FILE, 'utf8').trim()}`).toString('base64')}`, ...(config.proxy ? ['-c', `http.proxy=${config.proxy}`] : [])] : [];
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
const notes = JSON.parse(readFileSync(join(root, 'src/core/release-notes.json'), 'utf8'));
const { version } = pkg, versionCode = channelVersionCode(pkg.versionCode, channel.name);
if (notes.version !== version) fail(`release-notes.json is for ${notes.version}, package.json is ${version}`);
// Each platform has its own changelog; empty lists mean the platform has no changes in this release.
const changes = platform => { const ru = notes[platform]?.ru?.length ?? 0, en = notes[platform]?.en?.length ?? 0; if (!ru !== !en) fail(`release-notes.json: "${platform}" needs both ru and en lines (or neither)`); return ru > 0; };
const withAndroid = changes('android');
if (!withAndroid && !changes('desktop')) fail('release-notes.json: no changes for android or desktop');
if (!withAndroid && args.has('--skip-desktop')) fail('--skip-desktop with empty android notes: nothing to release');
if (!withAndroid && args.has('--telegram')) fail('--telegram attaches the APK, and this release has no Android build');
const filename = `SoundSense-${version}-${channel.name}.apk`;
const jdk = process.env.JAVA_HOME || resolve(root, '.toolchain/jdk-21');
const apk = join(BUILDS, filename);
console.log(`SoundSense ${version} ${channel.name} (${versionCode})${dry ? ' — dry run' : ''}`);
// Desktop: built only when it has changes (the AppImage and the installer go in the same signed manifest).
const withDesktop = changes('desktop') && !args.has('--skip-desktop');
console.log(`Platforms: ${[withAndroid && 'Android', withDesktop && 'desktop'].filter(Boolean).join(' + ')}`);

if (!args.has('--skip-tests')) {
  step('Checks');
  run('npm', ['run', 'check']); run('npm', ['run', 'lint']); run('npm', ['test']);
  if (args.has('--full-tests')) { run('npm', ['run', 'test:ui']); run('npm', ['run', 'test:channels']); }
}
let sha = '';
if (withAndroid) {
  if (!args.has('--skip-build')) { step('Build APK'); run('npm', ['run', `android:apk:${channel.name}`]); }
  if (!existsSync(apk)) fail('APK not found');
  step('Verify APK');
  const { tools } = verifyApk(apk, channel.name, version, versionCode);
  const certs = run(join(tools, 'apksigner'), ['verify', '--print-certs', apk], { capture: true, env: { PATH: `${jdk}/bin:${process.env.PATH}` } });
  if (!certs.includes(EXPECTED_CERT)) fail('APK is signed with a different certificate — Android would refuse the update. Use the original signing key.');
  sha = createHash('sha256').update(readFileSync(apk)).digest('hex');
  console.log(`${filename}: ${statSync(apk).size} bytes, sha256 ${sha}`);
}

const appImage = join(root, `artifacts/desktop/${channel.name}/SoundSense-${version}-${channel.name}-x86_64.AppImage`);
const appImageUrl = `https://github.com/${REPO}/releases/download/v${version}/${basename(appImage)}`;
// The APK is also a release asset: github.com release downloads work where raw.githubusercontent.com is blocked.
const apkUrl = `https://github.com/${REPO}/releases/download/v${version}/${filename}`;
if (withDesktop) {
  if (!args.has('--skip-build')) { step('Build AppImage'); run('npm', ['run', channel.name === 'beta' ? 'desktop:appimage:beta' : 'desktop:appimage']); }
  if (!existsSync(appImage)) fail('AppImage not found');
  console.log(`${basename(appImage)}: ${statSync(appImage).size} bytes`);
}
// Windows x64: installer (updates itself) and portable build, both attached to the GitHub release.
const withWindows = withDesktop && !args.has('--skip-windows');
const windowsDir = join(root, `artifacts/desktop/${channel.name}/windows-x64`);
const windowsFiles = ['setup', 'portable'].map(kind => join(windowsDir, `SoundSense-${version}-${channel.name}-windows-x64-${kind}.exe`));
if (withWindows) {
  if (!args.has('--skip-build')) { step('Build Windows x64'); run('npm', ['run', channel.name === 'beta' ? 'desktop:win:beta' : 'desktop:win']); }
  for (const file of windowsFiles) { if (!existsSync(file)) fail(`${basename(file)} not found`); console.log(`${basename(file)}: ${statSync(file).size} bytes`); }
}

step('Sign manifest');
mkdirSync(BUILDS, { recursive: true });
const signed = join(BUILDS, `${channel.name}-${version}.json`);
// The platform without changes keeps its build from the published manifest of this channel.
let previousFile;
if (!withAndroid || !withDesktop) {
  const published = run('curl', ['-fsSL', '--connect-timeout', '20', ...via, `${ORIGIN}/${channel.name}.json?ts=${Date.now()}`], { capture: true, soft: true });
  if (published.status === 0) { previousFile = join(BUILDS, `${channel.name}-previous.json`); writeFileSync(previousFile, Buffer.from(JSON.parse(published.stdout).payload, 'base64').toString('utf8')); }
  else if (!withAndroid) fail(`Cannot read the published ${channel.name}.json: a desktop-only release keeps the Android build from it`);
  else console.log(`No published ${channel.name}.json: the manifest has no desktop build.`);
}
run('node', ['scripts/release/sign-manifest.mjs', withAndroid ? apk : '-', signed, version, String(versionCode), ORIGIN], { env: { SS_CHANNEL: channel.name, SS_EXTRA_URLS: apkUrl, ...(previousFile ? { SS_PREVIOUS: previousFile } : {}), ...(withDesktop ? { SS_LINUX_APPIMAGE: appImage, SS_LINUX_URL: appImageUrl } : {}), ...(withWindows ? { SS_WINDOWS_SETUP: windowsFiles[0], SS_WINDOWS_URL: `https://github.com/${REPO}/releases/download/v${version}/${encodeURIComponent(basename(windowsFiles[0]))}` } : {}) } });

/** GitHub REST call through curl (the proxy from .release/config.json, the token from .release/github-token). */
function github(method, url, { json, file } = {}) {
  const token = readFileSync(TOKEN_FILE, 'utf8').trim();
  const list = ['-sS', '--connect-timeout', '20', '-m', file ? '3000' : '60', ...via, '-X', method, '-H', `Authorization: Bearer ${token}`, '-H', 'Accept: application/vnd.github+json', '-H', 'X-GitHub-Api-Version: 2022-11-28', '-w', '\n%{http_code}'];
  if (json) list.push('-H', 'Content-Type: application/json', '--data-binary', JSON.stringify(json));
  if (file) list.push('--limit-rate', '5M', '-H', 'Content-Type: application/octet-stream', '--data-binary', `@${file}`);
  const result = run('curl', [...list, url], { capture: true, soft: true });
  if (result.status !== 0) return { status: 0, body: { message: `curl exit ${result.status}: ${String(result.stderr).trim().split('\n').pop()}` } };
  const out = result.stdout, cut = out.lastIndexOf('\n');
  let body = null; try { body = JSON.parse(out.slice(0, cut)); } catch { /* No JSON body. */ }
  return { status: Number(out.slice(cut + 1)), body };
}
/** Release assets of v<version>: the AppImage (over 100 MB, it cannot live in a git branch) and a copy of the APK. */
function uploadAssets(files) {
  if (!existsSync(TOKEN_FILE)) fail(`Release assets are uploaded through the GitHub API: put a token with Contents: write in ${TOKEN_FILE}`);
  const base = `https://api.github.com/repos/${REPO}`, tag = `v${version}`;
  let release = github('GET', `${base}/releases/tags/${tag}`);
  if (release.status === 404) {
    const link = file => `[\`${basename(file)}\`](https://github.com/${REPO}/releases/download/${tag}/${encodeURIComponent(basename(file))})`;
    const rows = [...(withAndroid ? [['**Android**', apk]] : []), ...(withWindows ? [['**Windows x64** — установщик · installer', windowsFiles[0]], ['**Windows x64** — без установки · portable', windowsFiles[1]]] : []), ...(withDesktop ? [['**Linux x64**', appImage]] : [])];
    const list = (title, lines) => [`**${title}**`, ...lines.map(line => `- ${line}`), ''];
    const beta = channel.name === 'beta';
    const body = [
      '> [!NOTE]', `> ${beta ? 'Бета-версия. ' : ''}Приложение обновится само${withWindows ? ' (кроме portable-версии для Windows: её скачивай отсюда)' : ''}.`, `> ${beta ? 'Beta build. ' : ''}The app updates itself${withWindows ? ' (except the Windows portable build: download it here)' : ''}.`, '',
      '## Скачать · Download', '', '| Платформа · Platform | Файл · File |', '|---|---|', ...rows.map(([name, file]) => `| ${name} | ${link(file)} |`), '',
      ...(withWindows ? ['Windows: файлы пока без подписи, SmartScreen может предупредить — **Подробнее → Выполнить в любом случае**.', 'Windows: the files are not signed yet; if SmartScreen warns, choose **More info → Run anyway**.', ''] : []),
      '## Что нового', '', ...(withDesktop ? list('ПК', notes.desktop.ru) : []), ...(withAndroid ? list('Android', notes.android.ru) : []),
      "## What's new", '', ...(withDesktop ? list('Desktop', notes.desktop.en) : []), ...(withAndroid ? list('Android', notes.android.en) : []),
    ].join('\n');
    release = github('POST', `${base}/releases`, { json: { tag_name: tag, target_commitish: run('git', ['rev-parse', 'HEAD'], { capture: true }).trim(), name: `SoundSense ${version}`, body, draft: false, prerelease: false } });
  }
  if (![200, 201].includes(release.status) || !release.body?.id) fail(`GitHub release ${tag}: HTTP ${release.status} ${release.body?.message ?? ''} (is the commit pushed?)`);
  for (const file of files) uploadAsset(release.body, file, tag);
}
function uploadAsset(release, file, tag) {
  const base = `https://api.github.com/repos/${REPO}`, name = basename(file), existing = release.assets?.find(asset => asset.name === name);
  if (existing) {
    if (existing.size === statSync(file).size) { console.log(`${name} is already attached to ${tag}`); return; }
    fail(`${name} is already published with other content. Raise version/versionCode.`);
  }
  console.log(`Uploading ${name} to ${tag}…`);
  let uploaded; for (let attempt = 1; attempt <= 4; attempt++) {
    uploaded = github('POST', `https://uploads.github.com/repos/${REPO}/releases/${release.id}/assets?name=${encodeURIComponent(name)}`, { file });
    if (uploaded.status === 201) break;
    console.log(`Attempt ${attempt} failed: HTTP ${uploaded.status} ${uploaded.body?.message ?? ''}`);
    const again = github('GET', `${base}/releases/${release.id}/assets`);   // A cut-off upload can leave a broken asset: remove it.
    for (const asset of Array.isArray(again.body) ? again.body : []) if (asset.name === name) github('DELETE', `${base}/releases/assets/${asset.id}`);
  }
  if (uploaded.status !== 201) fail(`Upload failed: HTTP ${uploaded.status} ${uploaded.body?.message ?? ''}`);
}

if (!dry) {
  step('Upload release assets'); uploadAssets([...(withAndroid ? [apk] : []), ...(withDesktop ? [appImage] : []), ...(withWindows ? windowsFiles : [])]);
  // The release page lists the newest build of every platform and channel, so /releases/latest always has all downloads.
  // Cosmetic step: a failure here must not stop the update from reaching the releases branch.
  step('Release page');
  try { refreshReleases(makeGithub(), { tags: [`v${version}`] }); } catch (error) { console.log(`Release page not updated: ${error.message}. Run: node scripts/release/github-release.mjs v${version}`); }
}

if (!dry) {
  step(`Publish to the ${BRANCH} branch`);
  const work = mkdtempSync(join(tmpdir(), 'ss-releases-'));
  try {
    run('git', ['init', '-q', '-b', BRANCH], { cwd: work });
    run('git', ['remote', 'add', 'origin', REMOTE], { cwd: work });
    // Keep the other channel's files from the previous release commit.
    const fetched = run('git', [...gitAuth, 'fetch', '-q', '--depth=1', 'origin', BRANCH], { cwd: work, soft: true, capture: true });
    if (fetched.status === 0) {
      run('git', ['checkout', '-q', 'FETCH_HEAD', '--', '.'], { cwd: work });
      // A desktop-only release keeps the channel's APK: the manifest still points to it.
      const old = withAndroid ? readdirSync(work).filter(name => name.endsWith(`-${channel.name}.apk`)) : [];
      for (const name of old) { if (name === filename && createHash('sha256').update(readFileSync(join(work, name))).digest('hex') !== sha) fail(`${filename} is already published with other content. Raise version/versionCode.`); rmSync(join(work, name)); }
    }
    if (withAndroid) copyFileSync(apk, join(work, filename));
    copyFileSync(signed, join(work, `${channel.name}.json`));
    writeFileSync(join(work, 'README.md'), `# SoundSense releases\n\nThis branch is updated automatically by the release script and is read by the app. It holds the latest signed \`stable.json\` / \`beta.json\` and the matching APK files. Do not edit by hand.\n\nSource code: the \`main\` branch.\n`);
    run('git', ['add', '-A'], { cwd: work });
    run('git', ['-c', 'user.name=SoundSense Releases', '-c', 'user.email=releases@users.noreply.github.com', 'commit', '-q', '-m', `SoundSense ${version} ${channel.name}`], { cwd: work });
    run('git', [...gitAuth, 'push', '-f', 'origin', `${BRANCH}:${BRANCH}`], { cwd: work });
  } finally { rmSync(work, { recursive: true, force: true }); }
  const live = JSON.parse(run('curl', ['-fsSL', '--connect-timeout', '20', ...via, `${ORIGIN}/${channel.name}.json?ts=${Date.now()}`], { capture: true }));
  const payload = JSON.parse(Buffer.from(live.payload, 'base64').toString('utf8'));
  if (payload.versionCode !== versionCode || payload.channel !== channel.name) console.log('Note: raw.githubusercontent.com may serve the previous file for a few minutes (CDN cache).');
  else console.log('Branch: OK');
}

// Announcements are posted by the channel bot (tools/telegram), which watches the releases branch. This step only attaches the APK on request.
if (args.has('--telegram')) {
  step('Post to Telegram');
  const { token, chat } = config.telegram?.[channel.name] ?? config.telegram ?? {};
  if (!token) console.log(`Skipped: no token in ${CONFIG}`);
  else if (!dry) {
    const escape = value => String(value).replace(/[&<>"]/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[char]);
    // The APK is attached here: only the Android changelog.
    const lines = notes.android;
    const quote = list => `<blockquote expandable>${list.map(line => `– ${escape(line)}`).join('\n')}</blockquote>`;
    const caption = [
      `<b>🎧 SoundSense ${escape(version)}${channel.name === 'beta' ? ' beta' : ''}</b>`,
      ...(channel.name === 'beta' ? ['', '⚠️ Бета-версия: возможны ошибки.'] : []),
      '', '🔄 Обновление приходит в самом приложении — скачивать вручную не обязательно.',
      '', '🇷🇺 RU:', quote(lines.ru), '', '🇺🇸 EN:', quote(lines.en),
    ].join('\n');
    const visible = caption.replace(/<[^>]+>/g, '').replace(/&(amp|lt|gt|quot);/g, 'x').length;
    if (visible > 1024) fail(`Telegram caption is ${visible} characters (limit 1024): shorten the "android" notes in release-notes.json`);
    mkdirSync(BUILDS, { recursive: true });
    const captionFile = join(BUILDS, 'telegram-caption.html'); writeFileSync(captionFile, caption);
    const answer = JSON.parse(run('curl', ['-sS', '--connect-timeout', '20', '-m', '600', ...via, '-F', `chat_id=${chat}`, '-F', 'parse_mode=HTML', '-F', `caption=<${captionFile}`, '-F', `document=@${apk};type=application/vnd.android.package-archive;filename=${filename}`, `https://api.telegram.org/bot${token}/sendDocument`], { capture: true }) || '{}');
    if (!answer.ok) fail(`Telegram: ${answer.description ?? 'no answer'}`);
    console.log('Telegram: posted');
  }
}
console.log(`\n✔ SoundSense ${version} ${channel.name} ${dry ? 'prepared (dry run)' : 'released'}`);
