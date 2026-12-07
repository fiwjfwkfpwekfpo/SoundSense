import { fetchText, links } from './lib.mjs';

export function lastAnnouncedRelease(value) {
  return typeof value === 'number' ? value : Math.max(value?.stable ?? 0, value?.beta ?? 0);
}

/** The two distribution manifests can describe the same release. Prefer its ordinary announcement. */
export async function publishedReleases(log, fetch = fetchText) {
  const entries = await Promise.all(['stable', 'beta'].map(async feed => {
    try {
      const text = await fetch(`${links.raw}/releases/${feed}.json`);
      if (!text) return undefined;
      const manifest = JSON.parse(Buffer.from(JSON.parse(text).payload, 'base64').toString('utf8'));
      if (manifest.schema !== 1 || (manifest.channel ?? 'stable') !== feed || !Number.isSafeInteger(manifest.versionCode)) throw new Error('Invalid manifest');
      return { manifest, prerelease: feed === 'beta' && manifest.prerelease !== false };
    } catch (error) {
      log(`${feed}.json: ${error.message}`);
      return undefined;
    }
  }));
  const releases = new Map();
  for (const entry of entries) {
    if (!entry) continue;
    const previous = releases.get(entry.manifest.version);
    if (!previous || previous.prerelease && !entry.prerelease) releases.set(entry.manifest.version, entry);
  }
  return [...releases.values()].sort((a, b) => a.manifest.versionCode - b.manifest.versionCode);
}
