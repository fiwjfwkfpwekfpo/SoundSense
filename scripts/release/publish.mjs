#!/usr/bin/env node
/**
 * Builds, verifies and signs a release. Ordinary releases update stable.json; --prerelease updates
 * beta.json. The first unified release writes both signed manifests and reuses the same artifacts.
 * The release branch holds the APKs referenced by its current manifests.
 */
import { readFileSync, existsSync, mkdirSync, writeFileSync, statSync, copyFileSync, readdirSync, rmSync, mkdtempSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { spawn, spawnSync, execFile } from 'node:child_process';
import { createWriteStream } from 'node:fs';
import { promisify } from 'node:util';
import { basename, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { FIRST_UNIFIED_VERSION, manifestFeeds, readPublishedManifest, releaseVersionCode } from './release.mjs';
import { generateReleaseNotes } from './release-notes.mjs';
import { artifactPlatform } from './manifest.mjs';
import { verifyApk } from './verify-apk.mjs';
import { makeGithub, refreshReleases } from './github-release.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
const args = new Set(process.argv.slice(2));
const dry = args.has('--dry-run');
const prerelease = args.has('--prerelease');
if (args.has('--help')) {
  console.log('Usage: npm run release -- [--prerelease] [--dry-run] [--skip-tests] [--skip-build] [--full-tests] [--skip-desktop] [--skip-windows] [--telegram]');
  console.log('--dry-run builds, verifies and signs locally without pushing to the releases branch or posting to Telegram.');
  process.exit(0);
}
const accepted = new Set(['--prerelease', '--dry-run', '--skip-tests', '--skip-build', '--full-tests', '--skip-desktop', '--skip-windows', '--telegram']);
for (const arg of args) if (!accepted.has(arg)) throw new Error(`Unknown option: ${arg}`);
const REPO = 'fiwjfwkfpwekfpo/SoundSense', BRANCH = 'releases';
const TOKEN_FILE = join(root, '.release/github-token');
// With a token file (fine-grained, Contents: read and write) the branch is pushed over HTTPS; otherwise over SSH.
const REMOTE = process.env.SS_RELEASES_REMOTE ?? (existsSync(TOKEN_FILE) ? `https://github.com/${REPO}.git` : `git@github.com:${REPO}.git`);
const ORIGIN = `https://raw.githubusercontent.com/${REPO}/${BRANCH}`;
const CONFIG = join(root, '.release/config.json'), BUILDS = join(root, 'artifacts/android');
const EXPECTED_CERT = process.env.SS_APK_CERT_SHA256 ?? '8f2c8e332938e36fbddbe1ba983ae3051a4f504a8bb0a257019f28a560bdf1f3';

const step = title => console.log(`\n▶ ${title}`);
const fail = message => { throw new Error(message); };
function run(cmd, list, options = {}) {
  const result = spawnSync(cmd, list, { cwd: options.cwd ?? root, stdio: options.capture ? ['ignore', 'pipe', 'pipe'] : 'inherit', encoding: 'utf8', env: { ...process.env, ...options.env } });
  if (result.status !== 0 && !options.soft) fail(`${cmd} failed${options.capture ? `\n${result.stderr || result.stdout}` : ''}`);
  return options.soft ? result : result.stdout ?? '';
}

const config = existsSync(CONFIG) ? JSON.parse(readFileSync(CONFIG, 'utf8')) : {};
const via = config.proxy ? ['-x', config.proxy] : [];
const gitAuth = existsSync(TOKEN_FILE) ? ['-c', `http.extraheader=Authorization: Basic ${Buffer.from(`x-access-token:${readFileSync(TOKEN_FILE, 'utf8').trim()}`).toString('base64')}`, ...(config.proxy ? ['-c', `http.proxy=${config.proxy}`] : [])] : [];
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
const notes = generateReleaseNotes();
const { version } = pkg, versionCode = releaseVersionCode(pkg.versionCode);
const unified = version === FIRST_UNIFIED_VERSION;
if (unified && prerelease) fail(`Publish ${FIRST_UNIFIED_VERSION} as an ordinary release so earlier stable and beta installations can update.`);
const feed = prerelease ? 'beta' : 'stable';
const feeds = unified ? manifestFeeds : [feed];
const releaseName = `SoundSense ${version}${prerelease ? ' · Prerelease' : ''}`;
// Empty changelog sections omit that platform from the release.
const changes = platform => notes[platform].ru.length > 0;
const withAndroid = changes('android');
if (!withAndroid && !changes('desktop')) fail('Changelogs: no changes for Android or desktop');
if (!withAndroid && args.has('--skip-desktop')) fail('--skip-desktop with empty android notes: nothing to release');
if (!withAndroid && args.has('--telegram')) fail('--telegram attaches the APK, and this release has no Android build');
const filename = `SoundSense-${version}.apk`;
const jdk = process.env.JAVA_HOME || resolve(root, '.toolchain/jdk-21');
const apk = join(BUILDS, filename);
console.log(`${releaseName} (${versionCode})${dry ? ' — dry run' : ''}`);
// Desktop: built only when it has changes (the AppImage and the installer go in the same signed manifest).
const withDesktop = changes('desktop') && !args.has('--skip-desktop');
const withWindows = withDesktop && !args.has('--skip-windows');
if (unified && (!withAndroid || !withWindows)) fail('The first unified release needs Android, Linux and Windows builds.');
console.log(`Platforms: ${[withAndroid && 'Android', withDesktop && 'desktop'].filter(Boolean).join(' + ')}`);

function fetchPublished(source) {
  const result = run('curl', ['-sSL', '--connect-timeout', '20', '--max-time', '60', ...via, '-w', '\n%{http_code}', `${ORIGIN}/${source}.json?ts=${Date.now()}`], { capture: true });
  const split = result.lastIndexOf('\n'), status = Number(result.slice(split + 1));
  if (status === 404) return undefined;
  if (status !== 200) fail(`Cannot read published ${source}.json: HTTP ${status}`);
  return readPublishedManifest(result.slice(0, split), source);
}

function checkReleaseVersion(published) {
  for (const source of feeds) {
    const target = published[source];
    if (target && (target.versionCode > versionCode || target.versionCode === versionCode && target.version !== version)) fail(`${source}.json is already at ${target.version} (${target.versionCode}); increase the release version.`);
  }
  if (prerelease && published.stable && published.stable.versionCode >= versionCode) fail('A prerelease must be newer than the latest ordinary release.');
}

const published = Object.fromEntries(manifestFeeds.map(source => [source, fetchPublished(source)]));
checkReleaseVersion(published);
const alreadyBuilt = Object.values(published).find(item => item?.versionCode === versionCode && item.version === version);
const skipBuild = args.has('--skip-build') || !!alreadyBuilt;

if (!args.has('--skip-tests')) {
  step('Checks');
  run('npm', ['run', 'check']); run('npm', ['run', 'lint']); run('npm', ['test']);
  if (args.has('--full-tests')) { run('npm', ['run', 'test:ui']); run('npm', ['run', 'test:build']); }
}
/** Builds the web part once, then the APK, the AppImage and the Windows packages at the same time. */
async function buildAll() {
  step('Build');
  run(process.execPath, ['scripts/build/web.mjs', 'build']);
  const jobs = [withAndroid && ['APK', 'android:apk'], withDesktop && ['AppImage', 'desktop:appimage'], withWindows && ['Windows x64', 'desktop:win']].filter(Boolean);
  const logs = join(root, 'artifacts/release-logs'); mkdirSync(logs, { recursive: true });
  const results = await Promise.all(jobs.map(([name, script]) => new Promise(done => {
    const started = Date.now(), log = join(logs, `${script.replace(':', '-')}.log`), out = createWriteStream(log);
    const child = spawn('npm', ['run', script], { cwd: root, env: { ...process.env, SS_WEB_READY: '1' }, stdio: ['ignore', 'pipe', 'pipe'] });
    child.stdout.pipe(out, { end: false }); child.stderr.pipe(out, { end: false });
    child.on('close', code => { out.end(); console.log(`${code === 0 ? '✔' : '✘'} ${name}: ${Math.round((Date.now() - started) / 1000)} s`); done({ name, code, log }); });
  })));
  const failed = results.filter(result => result.code !== 0);
  for (const result of failed) console.log(`\n--- ${result.name} (${result.log}) ---\n${readFileSync(result.log, 'utf8').split('\n').slice(-40).join('\n')}`);
  if (failed.length) fail(`Build failed: ${failed.map(result => result.name).join(', ')}`);
}
if (!skipBuild) await buildAll();
let sha = '';
if (withAndroid) {
  if (!existsSync(apk)) fail('APK not found');
  step('Verify APK');
  const { tools } = verifyApk(apk, version, versionCode);
  const certs = run(join(tools, 'apksigner'), ['verify', '--print-certs', apk], { capture: true, env: { PATH: `${jdk}/bin:${process.env.PATH}` } });
  if (!certs.includes(EXPECTED_CERT)) fail('APK is signed with a different certificate — Android would refuse the update. Use the original signing key.');
  sha = createHash('sha256').update(readFileSync(apk)).digest('hex');
  console.log(`${filename}: ${statSync(apk).size} bytes, sha256 ${sha}`);
}

const appImage = join(root, `artifacts/desktop/SoundSense-${version}-x86_64.AppImage`);
const appImageUrl = `https://github.com/${REPO}/releases/download/v${version}/${basename(appImage)}`;
// The APK is also a release asset: github.com release downloads work where raw.githubusercontent.com is blocked.
const apkUrl = `https://github.com/${REPO}/releases/download/v${version}/${filename}`;
if (withDesktop) {
  if (!existsSync(appImage)) fail('AppImage not found');
  console.log(`${basename(appImage)}: ${statSync(appImage).size} bytes`);
}
// Windows x64: installer (updates itself) and portable build, both attached to the GitHub release.
const windowsDir = join(root, 'artifacts/desktop/windows-x64');
const windowsFiles = ['setup', 'portable'].map(kind => join(windowsDir, `SoundSense-${version}-windows-x64-${kind}.exe`));
if (withWindows) {
  for (const file of windowsFiles) { if (!existsSync(file)) fail(`${basename(file)} not found`); console.log(`${basename(file)}: ${statSync(file).size} bytes`); }
}

step('Sign manifest');
mkdirSync(BUILDS, { recursive: true });
const signed = new Map(), publishedAt = alreadyBuilt?.publishedAt ?? new Date().toISOString();
for (const source of feeds) {
  // A prerelease can inherit platform versions and notes from the ordinary feed.
  const previous = published[source], ordinary = published.stable;
  const baseline = alreadyBuilt ?? (source === 'beta' && ordinary && (!previous || ordinary.versionCode > previous.versionCode) ? ordinary : previous);
  let previousFile;
  if (baseline && (!withAndroid || !withDesktop)) {
    previousFile = join(BUILDS, `${source}-previous.json`);
    writeFileSync(previousFile, JSON.stringify(baseline));
  }
  const output = join(BUILDS, `${source}-${version}.json`);
  run(process.execPath, ['scripts/release/sign-manifest.mjs', withAndroid ? apk : '-', output, version, String(versionCode), ORIGIN], { env: {
    SS_MANIFEST_FEED: source, SS_PUBLISHED_AT: publishedAt, SS_EXTRA_URLS: apkUrl, SS_PREVIOUS: previousFile ?? '',
    SS_LINUX_APPIMAGE: withDesktop ? appImage : '', SS_LINUX_URL: appImageUrl,
    SS_WINDOWS_SETUP: withWindows ? windowsFiles[0] : '',
    SS_WINDOWS_URL: withWindows ? `https://github.com/${REPO}/releases/download/v${version}/${encodeURIComponent(basename(windowsFiles[0]))}` : '',
  } });
  if (alreadyBuilt) {
    const candidate = readPublishedManifest(readFileSync(output, 'utf8'), source);
    for (const platform of ['android', 'desktop']) {
      if (candidate.platforms?.[platform]?.versionCode !== alreadyBuilt.platforms?.[platform]?.versionCode) fail('Use the previously published build and options when promoting or retrying a release.');
    }
    const identity = artifact => [artifact.filename, artifact.size, artifact.sha256].join(':');
    const previousArtifacts = Object.entries(alreadyBuilt.artifacts)
      .filter(([name]) => !alreadyBuilt.platforms || alreadyBuilt.platforms[artifactPlatform(name)]?.versionCode === versionCode)
      .map(([, artifact]) => identity(artifact)).sort();
    const candidateArtifacts = Object.values(candidate.artifacts).map(identity).sort();
    if (previousArtifacts.join(',') !== candidateArtifacts.join(',')) fail('The artifacts differ from the previously published release.');
  }
  signed.set(source, output);
}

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
/** Uploads one release asset. */
async function upload(url, file) {
  const token = readFileSync(TOKEN_FILE, 'utf8').trim();
  const list = ['-sS', '--connect-timeout', '20', '-m', '3000', ...via, '-X', 'POST', '-H', `Authorization: Bearer ${token}`, '-H', 'Accept: application/vnd.github+json', '-H', 'X-GitHub-Api-Version: 2022-11-28', '-w', '\n%{http_code}',
    '--http1.1', '--limit-rate', '2500K', '-H', 'Content-Type: application/octet-stream', '--data-binary', `@${file}`, url];
  let out;
  try { ({ stdout: out } = await promisify(execFile)('curl', list, { maxBuffer: 16 * 1024 * 1024 })); }
  catch (error) { return { status: 0, body: { message: `curl: ${String(error.stderr || error.message).trim().split('\n').pop()}` } }; }
  const cut = out.lastIndexOf('\n');
  let body = null; try { body = JSON.parse(out.slice(0, cut)); } catch { /* No JSON body. */ }
  return { status: Number(out.slice(cut + 1)), body };
}
/** Release assets of v<version>: the AppImage (over 100 MB, it cannot live in a git branch) and a copy of the APK. */
async function uploadAssets(files) {
  if (!existsSync(TOKEN_FILE)) fail(`Release assets are uploaded through the GitHub API: put a token with Contents: write in ${TOKEN_FILE}`);
  const base = `https://api.github.com/repos/${REPO}`, tag = `v${version}`;
  let release = github('GET', `${base}/releases/tags/${tag}`);
  if (release.status === 404) {
    const link = file => `[\`${basename(file)}\`](https://github.com/${REPO}/releases/download/${tag}/${encodeURIComponent(basename(file))})`;
    const rows = [...(withAndroid ? [['**Android**', apk]] : []), ...(withWindows ? [['**Windows x64** — установщик · installer', windowsFiles[0]], ['**Windows x64** — без установки · portable', windowsFiles[1]]] : []), ...(withDesktop ? [['**Linux x64**', appImage]] : [])];
    const list = (title, lines) => [`**${title}**`, ...lines.map(line => `- ${line}`), ''];
    const body = [
      '> [!NOTE]', `> ${prerelease ? 'Предрелиз. ' : ''}Приложение обновится само${withWindows ? ' (кроме portable-версии для Windows: её скачивай отсюда)' : ''}.`, `> ${prerelease ? 'Prerelease. ' : ''}The app updates itself${withWindows ? ' (except the Windows portable build: download it here)' : ''}.`, '',
      '## Скачать · Download', '', '| Платформа · Platform | Файл · File |', '|---|---|', ...rows.map(([name, file]) => `| ${name} | ${link(file)} |`), '',
      ...(withWindows ? ['Windows: файлы пока без подписи, SmartScreen может предупредить — **Подробнее → Выполнить в любом случае**.', 'Windows: the files are not signed yet; if SmartScreen warns, choose **More info → Run anyway**.', ''] : []),
      '## Что нового', '', ...(withDesktop ? list('ПК', notes.desktop.ru) : []), ...(withAndroid ? list('Android', notes.android.ru) : []),
      "## What's new", '', ...(withDesktop ? list('Desktop', notes.desktop.en) : []), ...(withAndroid ? list('Android', notes.android.en) : []),
    ].join('\n');
    release = github('POST', `${base}/releases`, { json: { tag_name: tag, target_commitish: run('git', ['rev-parse', 'HEAD'], { capture: true }).trim(), name: releaseName, body, draft: false, prerelease } });
  }
  if (![200, 201].includes(release.status) || !release.body?.id) fail(`GitHub release ${tag}: HTTP ${release.status} ${release.body?.message ?? ''} (is the commit pushed?)`);
  // One at a time: parallel uploads get cut off on a slow line.
  for (const file of files) await uploadAsset(release.body, file, tag);
  if (release.body.prerelease !== prerelease) {
    const promoted = github('PATCH', `${base}/releases/${release.body.id}`, { json: { prerelease, name: releaseName } });
    if (promoted.status !== 200) fail(`GitHub release ${tag}: HTTP ${promoted.status} ${promoted.body?.message ?? ''}`);
  }
}
async function uploadAsset(release, file, tag) {
  const base = `https://api.github.com/repos/${REPO}`, name = basename(file);
  const digest = 'sha256:' + createHash('sha256').update(readFileSync(file)).digest('hex');
  function alreadyUploaded(asset) {
    if (!asset || asset.state === 'starter') return false;
    if (asset.digest !== digest) fail(asset.digest ? `${name} is already published with other content. Raise version/versionCode.` : `GitHub has no digest for the existing ${name}; its content could not be verified.`);
    console.log(`${name} is already attached to ${tag}`);
    return true;
  }
  if (alreadyUploaded(release.assets?.find(asset => asset.name === name))) return;
  console.log(`Uploading ${name} to ${tag}…`);
  let uploaded;
  for (let attempt = 1; attempt <= 4; attempt++) {
    uploaded = await upload(`https://uploads.github.com/repos/${REPO}/releases/${release.id}/assets?name=${encodeURIComponent(name)}`, file);
    if (uploaded.status === 201) return;
    console.log(`Attempt ${attempt} failed: HTTP ${uploaded.status} ${uploaded.body?.message ?? ''}`);
    const current = github('GET', `${base}/releases/${release.id}/assets`);
    const asset = Array.isArray(current.body) ? current.body.find(item => item.name === name) : undefined;
    if (alreadyUploaded(asset)) return;
    if (asset?.state === 'starter') github('DELETE', `${base}/releases/assets/${asset.id}`);
  }
  fail(`Upload failed: HTTP ${uploaded.status} ${uploaded.body?.message ?? ''}`);
}

if (!dry) {
  // Extra downloads of this version, such as the networks of the DJ mode (desktop/media/dj/models.mjs).
  const extraDir = join(root, 'artifacts/models', version), extras = existsSync(extraDir) ? readdirSync(extraDir).map(name => join(extraDir, name)) : [];
  step('Upload release assets'); await uploadAssets([...extras, ...(withAndroid ? [apk] : []), ...(withDesktop ? [appImage] : []), ...(withWindows ? windowsFiles : [])]);
  // The page lists a single build per platform; a formatting failure does not delay delivery.
  step('Release page');
  try { refreshReleases(makeGithub(), { tags: [`v${version}`] }); } catch (error) { console.log(`Release page not updated: ${error.message}. Run: node scripts/release/github-release.mjs v${version}`); }

  step(`Publish to the ${BRANCH} branch`);
  const work = mkdtempSync(join(BUILDS, 'releases-'));
  try {
    run('git', ['init', '-q', '-b', BRANCH], { cwd: work });
    run('git', ['remote', 'add', 'origin', REMOTE], { cwd: work });
    const fetched = run('git', [...gitAuth, 'fetch', '-q', '--depth=1', 'origin', BRANCH], { cwd: work, soft: true, capture: true });
    let head = '';
    if (fetched.status === 0) {
      head = run('git', ['rev-parse', 'FETCH_HEAD'], { cwd: work, capture: true }).trim();
      run('git', ['checkout', '-q', 'FETCH_HEAD', '--', '.'], { cwd: work });
    } else {
      const probe = run('git', [...gitAuth, 'ls-remote', '--exit-code', 'origin', `refs/heads/${BRANCH}`], { cwd: work, soft: true, capture: true });
      if (probe.status !== 2) fail(`Could not fetch the ${BRANCH} branch: ${fetched.stderr.trim()}`);
    }
    const readBranch = source => {
      const file = join(work, `${source}.json`);
      return existsSync(file) ? readPublishedManifest(readFileSync(file, 'utf8'), source) : undefined;
    };
    const branch = Object.fromEntries(manifestFeeds.map(source => [source, readBranch(source)]));
    checkReleaseVersion(branch);
    for (const source of manifestFeeds) {
      if (JSON.stringify(branch[source]) !== JSON.stringify(published[source])) fail(`Published ${source}.json changed while preparing this release. Retry with the current branch.`);
    }
    if (withAndroid) {
      const target = join(work, filename);
      if (existsSync(target) && createHash('sha256').update(readFileSync(target)).digest('hex') !== sha) fail(`${filename} is already published with other content. Raise version/versionCode.`);
      copyFileSync(apk, target);
    }
    for (const [source, file] of signed) copyFileSync(file, join(work, `${source}.json`));
    const retained = new Set();
    for (const source of manifestFeeds) {
      const manifest = readBranch(source);
      if (manifest?.artifacts.android) retained.add(manifest.artifacts.android.filename);
      const target = manifest?.platforms?.android?.version;
      if (target) for (const suffix of ['', '-stable', '-beta']) retained.add(`SoundSense-${target}${suffix}.apk`);
    }
    for (const file of readdirSync(work)) if (/^SoundSense-.*\.apk$/.test(file) && !retained.has(file)) rmSync(join(work, file));
    writeFileSync(join(work, 'README.md'), '# SoundSense releases\n\nSigned update feeds: `stable.json` for ordinary releases and `beta.json` for prereleases. The manifests can point to the same APK. This branch is updated automatically.\n\nSource code: the `main` branch.\n');
    run('git', ['add', '-A'], { cwd: work });
    run('git', ['-c', 'user.name=SoundSense Releases', '-c', 'user.email=releases@users.noreply.github.com', 'commit', '-q', '-m', releaseName], { cwd: work });
    run('git', [...gitAuth, 'push', `--force-with-lease=refs/heads/${BRANCH}:${head}`, 'origin', `${BRANCH}:${BRANCH}`], { cwd: work });
  } finally { rmSync(work, { recursive: true, force: true }); }
  for (const source of feeds) {
    const live = fetchPublished(source);
    if (live?.versionCode === versionCode) console.log(`${source}.json: OK`);
    else console.log(`${source}.json: the CDN may serve its cached copy for a few minutes.`);
  }
}

// Announcements are posted by the channel bot (tools/telegram), which watches the releases branch. This step only attaches the APK on request.
if (args.has('--telegram')) {
  step('Post to Telegram');
  const { token, chat } = config.telegram ?? {};
  if (!token) console.log(`Skipped: no token in ${CONFIG}`);
  else if (!dry) {
    const escape = value => String(value).replace(/[&<>"]/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[char]);
    // The APK is attached here: only the Android changelog.
    const lines = notes.android;
    const quote = list => `<blockquote expandable>${list.map(line => `– ${escape(line)}`).join('\n')}</blockquote>`;
    const caption = [
      `<b>🎧 SoundSense ${escape(version)}${prerelease ? ' · Предрелиз' : ''}</b>`,
      ...(prerelease ? ['', '⚠️ В предрелизе возможны ошибки.'] : []),
      '', '🔄 Обновление приходит в самом приложении — скачивать вручную не обязательно.',
      '', '🇷🇺 RU:', quote(lines.ru), '', '🇺🇸 EN:', quote(lines.en),
    ].join('\n');
    const visible = caption.replace(/<[^>]+>/g, '').replace(/&(amp|lt|gt|quot);/g, 'x').length;
    if (visible > 1024) fail(`Telegram caption is ${visible} characters (limit 1024): shorten the Android changelog`);
    mkdirSync(BUILDS, { recursive: true });
    const captionFile = join(BUILDS, 'telegram-caption.html'); writeFileSync(captionFile, caption);
    const answer = JSON.parse(run('curl', ['-sS', '--connect-timeout', '20', '-m', '600', ...via, '-F', `chat_id=${chat}`, '-F', 'parse_mode=HTML', '-F', `caption=<${captionFile}`, '-F', `document=@${apk};type=application/vnd.android.package-archive;filename=${filename}`, `https://api.telegram.org/bot${token}/sendDocument`], { capture: true }) || '{}');
    if (!answer.ok) fail(`Telegram: ${answer.description ?? 'no answer'}`);
    console.log('Telegram: posted');
  }
}
console.log(`\n✔ ${releaseName} ${dry ? 'prepared (dry run)' : 'released'}`);
