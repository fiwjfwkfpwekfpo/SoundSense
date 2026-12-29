#!/usr/bin/env node
/**
 * The whole release in one command: takes the entries under «Следующая версия» from the changelogs,
 * chooses the number, runs every check, builds, commits, pushes and publishes.
 *
 *   npm run ship -- --plan      only shows the number and the entries
 *   npm run ship -- --dry-run   everything up to the push, then puts the files back
 *   npm run ship                releases; [--fast] [--prerelease] [--version 2.0.0]
 *
 * Until the push a failure leaves the repository as it was.
 */
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { verify } from '../check/verify.mjs';
import { nextVersion, noteProblems, pendingNotes, stampChangelog } from './next-version.mjs';
import { generateReleaseNotes } from './release-notes.mjs';
import { REMOTE, config, gitAuth } from './remote.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
const args = process.argv.slice(2), has = name => args.includes(name), chosen = has('--version') ? args[args.indexOf('--version') + 1] : undefined;
const unknown = args.filter(arg => !['--plan', '--dry-run', '--fast', '--prerelease', '--version', chosen].includes(arg));
if (unknown.length || has('--version') && !/^\d+\.\d+\.\d+$/.test(chosen ?? '')) { console.error('Usage: npm run ship -- [--plan] [--dry-run] [--fast] [--prerelease] [--version 2.0.0]'); process.exit(1); }
const fail = message => { throw new Error(message); };
const read = path => readFileSync(join(root, path), 'utf8'), write = (path, text) => writeFileSync(join(root, path), text);
function git(...list) {
  const result = spawnSync('git', list, { cwd: root, encoding: 'utf8' });
  if (result.status !== 0) fail(`git ${list.find(item => !item.includes('=') && item !== '-c')}: ${(result.stderr || result.stdout).trim()}`);
  return result.stdout.trim();
}
const publish = (...options) => { const result = spawnSync(process.execPath, ['--no-warnings', 'scripts/release/publish.mjs', '--skip-tests', ...(has('--prerelease') ? ['--prerelease'] : []), ...options], { cwd: root, stdio: 'inherit' }); if (result.status !== 0) fail('Publishing failed'); };

const logs = { android: 'docs/CHANGELOG.android.md', desktop: 'docs/CHANGELOG.desktop.md' };
const notes = { android: pendingNotes(read(logs.android)), desktop: pendingNotes(read(logs.desktop)) }, all = [...notes.android, ...notes.desktop];
const manifest = JSON.parse(read('package.json')), version = chosen ?? nextVersion(manifest.version, all);

/** Everything that is about to become public. */
function checkCommits() {
  const range = 'origin/main..HEAD', problems = [];
  for (const line of git('log', '--format=%h %ae', range).split('\n').filter(Boolean)) if (!line.endsWith('@users.noreply.github.com')) problems.push(`author of ${line}`);
  const messages = git('log', '--format=%B', range); if (/^[\w-]+-by: |^[\w-]+: https?:/im.test(messages)) problems.push('a trailer in a commit message');
  // The words that must not get into the repository are kept out of it as well.
  const words = config.forbidden && new RegExp(config.forbidden, 'i');
  if (words) {
    if (words.test(messages)) problems.push('a forbidden word in a commit message');
    const found = spawnSync('git', ['grep', '-nIiE', config.forbidden, '--', '.', ':!package-lock.json'], { cwd: root, encoding: 'utf8' }).stdout.trim();
    if (found) problems.push(`forbidden words:\n${found.split('\n').slice(0, 10).join('\n')}`);
  }
  if (problems.length) fail(`Not fit for the public repository: ${problems.join('; ')}`);
}
/** Packages of earlier versions stay in GitHub Releases. */
function prune() {
  for (const folder of ['artifacts/android', 'artifacts/desktop', 'artifacts/desktop/windows-x64'].filter(path => existsSync(join(root, path)))) for (const name of readdirSync(join(root, folder))) {
    const match = /^(?:SoundSense|stable|beta)-(\d+\.\d+\.\d+)\b.*\.(?:apk|AppImage|exe|json)$/.exec(name);
    if (match && match[1] !== version) rmSync(join(root, folder, name));
  }
}

function printPlan() {
  console.log(`SoundSense ${manifest.version} → ${version}`);
  for (const [platform, title] of [['desktop', 'ПК'], ['android', 'Android']]) console.log(`\n${title}${notes[platform].length ? `\n${notes[platform].map(note => `- ${note.ru}`).join('\n')}` : ': no changes, keeps its version'}`);
}

const stamped = [...Object.values(logs), 'package.json', 'src/ui/settings/schema.ts', 'src/core/updates/release-notes.json', 'src/core/updates/release-history.json'];
/** Takes back only what this script has changed: other files may have been edited meanwhile. */
function undo() { git('reset', '-q', '--soft', before); git('restore', '--staged', '--worktree', `--source=${before}`, '--', ...stamped); }
let before, pushed = false;
try {
  if (!all.length) fail('Nothing to release: add entries under «## Следующая версия» in docs/CHANGELOG.android.md and docs/CHANGELOG.desktop.md');
  printPlan();
  const problems = [...new Set(noteProblems(all))]; if (problems.length) fail(`Changelog:\n- ${problems.join('\n- ')}`);
  if (has('--plan')) process.exit(0);
  if (git('branch', '--show-current') !== 'main') fail('Releases are made from main');
  if (git('status', '--porcelain')) fail('Commit or put away the changes first');
  git(...gitAuth, 'fetch', '-q', REMOTE, '+main:refs/remotes/origin/main');
  if (git('rev-list', '--count', 'HEAD..origin/main') !== '0') fail('origin/main has commits that are not here');
  checkCommits();

  before = git('rev-parse', 'HEAD');
  for (const [platform, path] of Object.entries(logs)) if (notes[platform].length) write(path, stampChangelog(read(path), version, new Date(), has('--prerelease')));
  write('package.json', read('package.json').replace(`"version": "${manifest.version}"`, `"version": "${version}"`).replace(`"versionCode": ${manifest.versionCode}`, `"versionCode": ${manifest.versionCode + 1}`));
  write('src/ui/settings/schema.ts', read('src/ui/settings/schema.ts').replaceAll("since: 'next'", `since: '${version}'`));
  generateReleaseNotes();
  console.log('\n▶ Checks'); await verify({ fast: has('--fast') });
  git('commit', '-q', '-m', `Release SoundSense ${version}`, '--', ...stamped);
  publish('--dry-run');
  if (has('--dry-run')) { undo(); console.log(`\n✔ ${version} is ready to be released; the files are back as they were`); process.exit(0); }
  console.log('\n▶ Push main'); git(...gitAuth, 'push', '-q', REMOTE, 'HEAD:main'); pushed = true; git('update-ref', 'refs/remotes/origin/main', 'HEAD');
  publish('--skip-build');
  prune();
} catch (error) {
  console.error(`\n✘ ${error.message}`);
  if (pushed) console.error(`main is pushed, the files are built. Finish with: npm run release -- --skip-tests --skip-build${has('--prerelease') ? ' --prerelease' : ''}`);
  else if (before) { undo(); console.error('Nothing is published, the files are back as they were'); }
  process.exit(1);
}
