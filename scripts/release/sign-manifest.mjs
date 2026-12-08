import { sign, createHash, createPublicKey } from 'node:crypto';
import { readFileSync, writeFileSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, basename } from 'node:path';
import { verifyApk } from './verify-apk.mjs';
import { UPDATE_CONTEXT } from './release.mjs';
import { createManifest } from './manifest.mjs';
import { readReleaseNotes } from './release-notes.mjs';

const args = process.argv.slice(2);
const unsigned = args.includes('--unsigned');
const [apk, output, version, code, origin = 'https://raw.githubusercontent.com/fiwjfwkfpwekfpo/SoundSense/releases'] = args.filter(arg => arg !== '--unsigned');
const versionCode = Number(code);
if (!apk || !output || !/^\d+\.\d+\.\d+(?:-[a-z\d.-]+)?$/i.test(version ?? '') || !Number.isSafeInteger(versionCode) || versionCode < 1) {
  throw new Error('Usage: sign-manifest APK|- OUTPUT VERSION VERSION_CODE [ORIGIN] [--unsigned]');
}

const artifact = (path, urls) => ({
  filename: basename(path), size: statSync(path).size,
  sha256: createHash('sha256').update(readFileSync(path)).digest('hex'), urls,
});
const artifacts = {};
if (apk !== '-') {
  verifyApk(apk, version, versionCode);
  const extras = String(process.env.SS_EXTRA_URLS ?? '').split(',').map(value => value.trim()).filter(value => /^https:\/\//.test(value));
  artifacts.android = artifact(apk, [...extras, `${origin.replace(/\/$/, '')}/${encodeURIComponent(basename(apk))}`].slice(0, 12));
}
for (const [platform, path, url] of [
  ['linux-appimage', process.env.SS_LINUX_APPIMAGE, process.env.SS_LINUX_URL],
  ['windows-x64', process.env.SS_WINDOWS_SETUP, process.env.SS_WINDOWS_URL],
]) {
  if (!path) continue;
  if (!/^https:\/\//.test(url ?? '')) throw new Error(`${platform} requires an HTTPS URL`);
  artifacts[platform] = artifact(path, [url]);
}

const previous = process.env.SS_PREVIOUS ? JSON.parse(readFileSync(process.env.SS_PREVIOUS, 'utf8')) : undefined;
const payload = createManifest({
  version, versionCode, channel: process.env.SS_MANIFEST_FEED ?? 'stable',
  publishedAt: process.env.SS_PUBLISHED_AT ?? new Date().toISOString(),
  release: readReleaseNotes(version), artifacts, previous,
});
if (unsigned) {
  writeFileSync(output, JSON.stringify(payload, null, 2) + '\n');
} else {
  const key = readFileSync(join(homedir(), '.local/share/SoundSense/signing/update-ed25519.pem'));
  const pinned = JSON.parse(readFileSync(new URL('../../src/core/updates/update-key.json', import.meta.url)));
  const actual = createPublicKey(key).export({ format: 'der', type: 'spki' }).subarray(-32).toString('hex');
  if (actual !== pinned.publicKey) throw new Error('Signing key does not match the pinned application key');
  const bytes = Buffer.from(JSON.stringify(payload));
  const signature = sign(null, Buffer.concat([Buffer.from(UPDATE_CONTEXT), bytes]), key).toString('hex');
  writeFileSync(output, JSON.stringify({ schema: 1, payload: bytes.toString('base64'), signature }, null, 2) + '\n');
  console.log(`Signed ${version} (${versionCode}). Private key stays on this computer.`);
}
