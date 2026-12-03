#!/usr/bin/env node
/**
 * GitHub release pages: title and the "Download" part of the description.
 *
 *   node scripts/release/github-release.mjs [--dry-run] [v1.4.20 …]
 *
 * A release may carry only one platform (an Android-only or a desktop-only version), yet
 * /releases/latest is where people go for any build. So the download tables of every release link
 * to the newest build of every platform and channel: the release's own file, or the file from the
 * latest earlier release that has it. Only the title and the description change — tags, assets and
 * the `releases` branch (where the app gets its updates) are not touched, so the update URLs in
 * the signed manifests stay valid.
 *
 * Releases before 1.4.16 are left alone. The part of the description from "## Что нового" on (release notes) is kept as it is.
 */
import { existsSync, readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const REPO = 'fiwjfwkfpwekfpo/SoundSense';
const root = fileURLToPath(new URL('../../', import.meta.url));
const API = `https://api.github.com/repos/${REPO}`;
const NOTES_HEADING = '## Что нового';

/** GitHub REST call through curl (proxy from .release/config.json, token from .release/github-token). */
export function makeGithub() {
  const tokenFile = join(root, '.release/github-token'), configFile = join(root, '.release/config.json');
  if (!existsSync(tokenFile)) throw new Error(`No GitHub token in ${tokenFile}`);
  const token = readFileSync(tokenFile, 'utf8').trim();
  const proxy = existsSync(configFile) ? JSON.parse(readFileSync(configFile, 'utf8')).proxy : undefined;
  return (method, url, { json } = {}) => {
    const list = ['-sS', '--connect-timeout', '20', '-m', '60', ...(proxy ? ['-x', proxy] : []), '-X', method, '-H', `Authorization: Bearer ${token}`, '-H', 'Accept: application/vnd.github+json', '-H', 'X-GitHub-Api-Version: 2022-11-28', '-w', '\n%{http_code}'];
    if (json) list.push('-H', 'Content-Type: application/json', '--data-binary', JSON.stringify(json));
    const result = spawnSync('curl', [...list, url], { encoding: 'utf8' });
    if (result.status !== 0) return { status: 0, body: { message: `curl exit ${result.status}: ${String(result.stderr).trim()}` } };
    const cut = result.stdout.lastIndexOf('\n');
    let body = null; try { body = JSON.parse(result.stdout.slice(0, cut)); } catch { /* No JSON body. */ }
    return { status: Number(result.stdout.slice(cut + 1)), body };
  };
}

const KINDS = [
  { key: 'android', ru: '**Android**', en: '', pattern: /^SoundSense-([\d.]+)-(stable|beta)\.apk$/ },
  { key: 'windows-setup', ru: '**Windows x64** — установщик', en: 'installer', pattern: /^SoundSense-([\d.]+)-(stable|beta)-windows-x64-setup\.exe$/ },
  { key: 'windows-portable', ru: '**Windows x64** — без установки', en: 'portable', pattern: /^SoundSense-([\d.]+)-(stable|beta)-windows-x64-portable\.exe$/ },
  { key: 'linux', ru: '**Linux x64** (AppImage)', en: '', pattern: /^SoundSense-([\d.]+)-(stable|beta)-x86_64\.AppImage$/ },
];
const compare = (a, b) => { const x = a.split('.').map(Number), y = b.split('.').map(Number); for (let i = 0; i < Math.max(x.length, y.length); i++) if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) - (y[i] ?? 0); return 0; };
const versionOf = release => release.tag_name.replace(/^v/, '');

/** Newest file of every platform and channel as of each release: its own assets first, then earlier releases. */
function buildTables(releases) {
  const sorted = [...releases].filter(release => /^v\d/.test(release.tag_name)).sort((a, b) => compare(versionOf(a), versionOf(b)));
  const current = {}, tables = new Map();
  for (const release of sorted) {
    for (const asset of release.assets ?? []) for (const kind of KINDS) {
      const match = kind.pattern.exec(asset.name);
      if (match) current[`${kind.key}:${match[2]}`] = { name: asset.name, version: match[1], url: asset.browser_download_url };
    }
    tables.set(release.id, { ...current });
  }
  return tables;
}

function renderTable(files, channel) {
  const rows = KINDS.map(kind => [kind, files[`${kind.key}:${channel}`]]).filter(([, file]) => file);
  if (!rows.length) return [];
  return ['| Платформа · Platform | Версия · Version | Файл · File |', '|---|---|---|',
    ...rows.map(([kind, file]) => `| ${kind.ru}${kind.en ? ` · ${kind.en}` : ''} | ${file.version} | [\`${file.name}\`](${file.url}) |`)];
}

export function renderBody(release, files) {
  const own = release.body?.indexOf(NOTES_HEADING) ?? -1;
  const notes = own >= 0 ? release.body.slice(own).trim() : '';
  const windows = Object.keys(files).some(key => key.startsWith('windows-'));
  const carried = Object.values(files).some(file => file.version !== versionOf(release));
  const stable = renderTable(files, 'stable'), beta = renderTable(files, 'beta');
  return [
    '> [!NOTE]',
    windows ? '> Приложение обновляется само (на Windows — установленная версия). Скачивать вручную нужно только первый раз.' : '> Приложение обновляется само. Скачивать вручную нужно только первый раз.',
    windows ? '> The app updates itself (on Windows, the installed build). Download by hand only the first time.' : '> The app updates itself. Download by hand only the first time.',
    '',
    '## Скачать · Download',
    '',
    ...(stable.length ? stable : beta), '',
    ...(carried ? ['Если платформа не менялась в этой версии, в таблице её последняя сборка. · Platforms without changes in this version link to their latest build.', ''] : []),
    ...(stable.length && beta.length ? ['<details>', '<summary><b>Бета-канал · Beta channel</b> — новые функции раньше, плагины и инструменты диагностики · new features earlier, plugins and diagnostics</summary>', '', ...beta, '', '</details>', ''] : []),
    ...(windows ? ['Windows: файлы пока без подписи, SmartScreen может предупредить — **Подробнее → Выполнить в любом случае**.', 'Windows: the files are not signed yet; if SmartScreen warns, choose **More info → Run anyway**.', ''] : []),
    ...(notes ? [notes, ''] : []),
  ].join('\n');
}

/** Rewrites title and download tables of the given tags (all releases when the list is empty). */
export function refreshReleases(github, { tags = [], dry = false, log = console.log } = {}) {
  const releases = [];
  for (let page = 1; ; page++) {
    const answer = github('GET', `${API}/releases?per_page=100&page=${page}`);
    if (answer.status !== 200 || !Array.isArray(answer.body)) throw new Error(`GitHub releases: HTTP ${answer.status} ${answer.body?.message ?? ''}`);
    releases.push(...answer.body);
    if (answer.body.length < 100) break;
  }
  const tables = buildTables(releases);
  for (const release of releases) {
    if (!tables.has(release.id) || (tags.length && !tags.includes(release.tag_name))) continue;
    // Releases before 1.4.16 (no Windows self-update, older layout) stay as they are.
    if (compare(versionOf(release), '1.4.16') < 0 || !release.body?.includes(NOTES_HEADING)) { log(`${release.tag_name}: old layout, skipped`); continue; }
    const name = `SoundSense ${versionOf(release)}`, body = renderBody(release, tables.get(release.id));
    if (name === release.name && body === release.body) { log(`${release.tag_name}: up to date`); continue; }
    if (dry) { log(`\n===== ${release.tag_name}: ${name}\n${body}`); continue; }
    const answer = github('PATCH', `${API}/releases/${release.id}`, { json: { name, body } });
    if (answer.status !== 200) throw new Error(`${release.tag_name}: HTTP ${answer.status} ${answer.body?.message ?? ''}`);
    log(`${release.tag_name}: updated`);
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const list = process.argv.slice(2);
  refreshReleases(makeGithub(), { dry: list.includes('--dry-run'), tags: list.filter(arg => !arg.startsWith('--')) });
}
