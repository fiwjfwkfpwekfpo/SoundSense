import { sign, createHash, createPublicKey } from 'node:crypto';
import { readFileSync, writeFileSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, basename } from 'node:path';
import { verifyApk } from './verify-apk.mjs';
import { FIRST_UNIFIED_VERSION, manifestFeeds, UPDATE_CONTEXT } from '../lib/release.mjs';
/*
 * Signs a manifest for one update feed. APK is "-" for a desktop-only release.
 * A release can change only one platform: the other one is carried over from the previous signed manifest
 * (SS_PREVIOUS: path to its decoded payload) with its own version, artifacts and changelog, so it is not offered
 * an update. `platforms` records which version each platform is at.
 */
const [apk, output, version, code, origin = 'https://raw.githubusercontent.com/fiwjfwkfpwekfpo/SoundSense/releases'] = process.argv.slice(2);
if (!apk || !output || !/^\d+\.\d+\.\d+(?:-[a-z\d.-]+)?$/i.test(version ?? '') || !Number.isSafeInteger(Number(code)) || Number(code) <= 0) throw new Error('Usage: sign-manifest APK|- OUTPUT VERSION VERSION_CODE [ORIGIN]');
const withAndroid = apk !== '-';
const feed = process.env.SS_MANIFEST_FEED ?? 'stable';
if (!manifestFeeds.includes(feed)) throw new Error('Unknown update feed');
if (withAndroid) verifyApk(apk, version, code);
const key = readFileSync(join(homedir(), '.local/share/SoundSense/signing/update-ed25519.pem'));
const pinned = JSON.parse(readFileSync(new URL('../../src/core/updates/update-key.json', import.meta.url)));
const actual = createPublicKey(key).export({ format: 'der', type: 'spki' }).subarray(-32).toString('hex');
if (actual !== pinned.publicKey) throw new Error('Signing key does not match the pinned application key');
const release = JSON.parse(readFileSync(new URL('../../src/core/updates/release-notes.json', import.meta.url)));
if (release.version !== version) throw new Error('Update release-notes.json for this version before signing');
const previous = process.env.SS_PREVIOUS ? JSON.parse(readFileSync(process.env.SS_PREVIOUS, 'utf8')) : undefined;
if (previous && previous.versionCode > Number(code)) throw new Error(`The previous manifest is ${previous.versionCode}; raise versionCode`);
/** Where a platform of the previous manifest was (manifests before `platforms` had one version for all). */
const previousTarget = name => previous?.platforms?.[name] ?? (previous ? { version: previous.version, versionCode: previous.versionCode } : undefined);
const DESKTOP = ['linux-appimage', 'windows', 'windows-x64'];
const file = path => ({ filename: basename(path), size: statSync(path).size, sha256: createHash('sha256').update(readFileSync(path)).digest('hex') });
// Separate changelogs: Android installs read `notes`, desktop builds read `desktopNotes`.
const pick = platform => ({ ru: release[platform]?.ru ?? [], en: release[platform]?.en ?? [] });
const current = { version, versionCode: Number(code) };
const publishedAt = process.env.SS_PUBLISHED_AT ?? new Date().toISOString();
const payload = { schema: 1, channel: feed, ...(feed === 'beta' && version === FIRST_UNIFIED_VERSION ? { prerelease: false } : {}), version, versionCode: Number(code), publishedAt, notes: { ru: [], en: [] }, platforms: {}, artifacts: {} };

if (withAndroid) {
  payload.notes = pick('android'); payload.platforms.android = current;
  payload.artifacts.android = { ...file(apk), urls: [...String(process.env.SS_EXTRA_URLS ?? '').split(',').map(value => value.trim()).filter(value => /^https:\/\//.test(value)), `${origin.replace(/\/$/, '')}/${encodeURIComponent(basename(apk))}`].slice(0, 12) };
} else {
  if (!previous?.artifacts?.android) throw new Error('A desktop-only release needs the previous manifest with an Android build (SS_PREVIOUS)');
  payload.notes = previous.notes; payload.platforms.android = previousTarget('android'); payload.artifacts.android = previous.artifacts.android;
}

// The desktop builds travel in the same manifest; they are too big for a git branch, so their addresses are GitHub Release assets.
if (process.env.SS_LINUX_APPIMAGE) {
  const url = process.env.SS_LINUX_URL;
  if (!/^https:\/\//.test(url ?? '')) throw new Error('SS_LINUX_URL must be an https address');
  payload.artifacts['linux-appimage'] = { ...file(process.env.SS_LINUX_APPIMAGE), urls: [url] };
}
// Windows x64: the installer (the portable build has no self-update).
if (process.env.SS_WINDOWS_SETUP) {
  const url = process.env.SS_WINDOWS_URL;
  if (!/^https:\/\//.test(url ?? '')) throw new Error('SS_WINDOWS_URL must be an https address');
  payload.artifacts['windows-x64'] = { ...file(process.env.SS_WINDOWS_SETUP), urls: [url] };
}
if (DESKTOP.some(name => payload.artifacts[name])) {
  payload.desktopNotes = pick('desktop'); payload.platforms.desktop = current;
} else if (previous && DESKTOP.some(name => previous.artifacts?.[name])) {
  // Android-only release: the desktop app stays at its version and is not offered this release.
  payload.desktopNotes = previous.desktopNotes ?? previous.notes; payload.platforms.desktop = previousTarget('desktop');
  for (const name of DESKTOP) if (previous.artifacts[name]) payload.artifacts[name] = previous.artifacts[name];
}
if (!withAndroid && !payload.platforms.desktop) throw new Error('Nothing to release: no APK and no desktop build');

const bytes = Buffer.from(JSON.stringify(payload));
const signature = sign(null, Buffer.concat([Buffer.from(UPDATE_CONTEXT), bytes]), key).toString('hex');
writeFileSync(output, JSON.stringify({ schema: 1, payload: bytes.toString('base64'), signature }, null, 2) + '\n');
const changed = Object.entries(payload.platforms).filter(([, target]) => target.versionCode === payload.versionCode).map(([name]) => name);
console.log(`Signed ${version} (${code}) for ${changed.join(' + ')}. Private key stays on this computer.`);
