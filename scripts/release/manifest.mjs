import { FIRST_UNIFIED_VERSION, manifestFeeds } from './release.mjs';

export const artifactPlatform = name => name === 'android' ? 'android' : 'desktop';

export function platformTarget(manifest, platform) {
  if (!manifest) return undefined;
  if (manifest.platforms) return manifest.platforms[platform];
  return Object.keys(manifest.artifacts).some(name => artifactPlatform(name) === platform)
    ? { version: manifest.version, versionCode: manifest.versionCode }
    : undefined;
}

export function createManifest({ version, versionCode, channel, publishedAt, release, artifacts, previous }) {
  if (!manifestFeeds.includes(channel)) throw new Error('Unknown update feed');
  if (release.version !== version) throw new Error('Changelog version does not match the release');
  if (previous?.versionCode > versionCode) throw new Error(`The previous manifest is ${previous.versionCode}; raise versionCode`);
  if (!Object.keys(artifacts).length) throw new Error('Nothing to release');
  const current = { version, versionCode };
  const platforms = {};
  const empty = { ru: [], en: [] };
  const notesFor = platform => {
    if (Object.keys(artifacts).some(name => artifactPlatform(name) === platform)) {
      platforms[platform] = current;
      return release[platform];
    }
    const target = platformTarget(previous, platform);
    if (!target) return empty;
    platforms[platform] = target;
    return platform === 'android' ? previous.notes : previous.desktopNotes ?? previous.notes;
  };
  return {
    schema: 1, channel, ...(channel === 'beta' && version === FIRST_UNIFIED_VERSION ? { prerelease: false } : {}),
    ...current, publishedAt, notes: notesFor('android'), desktopNotes: notesFor('desktop'), platforms, artifacts,
  };
}
