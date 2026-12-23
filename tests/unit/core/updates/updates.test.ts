import { describe, expect, it, vi } from 'vitest';
import { generateKeyPairSync, sign } from 'node:crypto';
import { createUpdates, UPDATE_CONTEXT, verifyUpdate } from '../../../../src/core/updates/updates';
import type { UpdateFeed, UpdateManifest } from '../../../../src/core/updates/updates';

const keys = generateKeyPairSync('ed25519');
const publicKey = keys.publicKey.export({ type: 'spki', format: 'der' }).subarray(-32).toString('hex');
function manifest(code = 2): UpdateManifest {
  return { schema: 1, version: `0.${code}.0`, versionCode: code, publishedAt: '2026-11-03T00:00:00Z', notes: { ru: ['Исправления'], en: ['Fixes'] }, artifacts: { android: { filename: 'SoundSense.apk', sha256: 'ab'.repeat(32), size: 1234, urls: ['https://mirror.test/SoundSense.apk'] } } };
}
function signed(value = manifest()) {
  const bytes = Buffer.from(JSON.stringify(value));
  return JSON.stringify({ schema: 1, payload: bytes.toString('base64'), signature: sign(null, Buffer.concat([Buffer.from(UPDATE_CONTEXT), bytes]), keys.privateKey).toString('hex') });
}
const feedUrls = (feed: UpdateFeed) => [`https://release.test/${feed}.json`];
const installed = { version: '0.1.0', versionCode: 1 };

describe('signed update trust and fallback', () => {
  it('rejects a manifest belonging to another feed before accepting a matching mirror', async () => {
    const data = new Map<string, string>();
    const storage = { getItem: (key: string) => data.get(key) ?? null, setItem: (key: string, value: string) => { data.set(key, value); } };
    const beta = { ...manifest(99), channel: 'beta' as const };
    const stable = { ...manifest(2), channel: 'stable' as const };
    const text = vi.fn(async (url: string) => signed(url.includes('beta') ? beta : stable));
    const updates = createUpdates({ http: { text }, installed, platform: 'android', publicKey, storage, urls: () => ['https://release.test/beta.json', 'https://release.test/stable.json'] });
    await updates.check();
    expect(text).toHaveBeenCalledTimes(2);
    expect(updates.getSnapshot()).toMatchObject({ phase: 'available', manifest: { channel: 'stable', versionCode: 2 } });
    expect(data.get('ss_update_highest_seen')).toBe('2');
  });
  it('keeps prerelease rollback protection separate and rejects a legacy stable manifest in the prerelease feed', async () => {
    const data = new Map([['ss_update_highest_seen', '99']]);
    const storage = { getItem: (key: string) => data.get(key) ?? null, setItem: (key: string, value: string) => { data.set(key, value); } };
    const options = { receivePrereleases: true, installed, platform: 'android' as const, publicKey, storage, urls: feedUrls };
    const legacy = createUpdates({ ...options, http: { text: async url => { if (url.endsWith('stable.json')) throw Error('Offline'); return signed(); } } });
    await legacy.check(); expect(legacy.getSnapshot()).toMatchObject({ phase: 'error', error: 'channel' });
    const beta = createUpdates({ ...options, http: { text: async url => signed(url.endsWith('beta.json') ? { ...manifest(), channel: 'beta' } : manifest(99)) } });
    await beta.check(); expect(beta.getSnapshot()).toMatchObject({ phase: 'available', manifest: { versionCode: 99 } });
    expect(data.get('ss_update_highest_seen')).toBe('99');
    expect(data.get('ss_update_highest_seen_beta')).toBe('2');
    const replay = createUpdates({ ...options, http: { text: async url => signed(url.endsWith('beta.json') ? { ...manifest(1), channel: 'beta' } : manifest(98)) } });
    await replay.check(); expect(replay.getSnapshot()).toMatchObject({ phase: 'error', error: 'rollback' });
  });
  it('checks only ordinary releases by default and chooses the newest authenticated release when opted in', async () => {
    let stable = manifest(2), prerelease = manifest(4);
    const text = vi.fn(async (url: string) => signed(url.endsWith('beta.json') ? { ...prerelease, channel: 'beta' } : { ...stable, channel: 'stable' }));
    const beta = createUpdates({ http: { text }, installed, platform: 'android', publicKey, urls: feedUrls });
    await beta.check();
    expect(text.mock.calls.map(call => call[0])).toEqual(feedUrls('stable'));
    expect(beta.getSnapshot()).toMatchObject({ phase: 'available', manifest: { channel: 'stable', versionCode: 2 } });
    await beta.setReceivePrereleases(true);
    expect(text.mock.calls.slice(1).map(call => call[0])).toEqual([...feedUrls('stable'), ...feedUrls('beta')]);
    expect(beta.getSnapshot()).toMatchObject({ phase: 'available', manifest: { channel: 'beta', versionCode: 4 } });
    stable = manifest(4); prerelease = manifest(4);
    await beta.check(); expect(beta.getSnapshot()).toMatchObject({ phase: 'available', manifest: { channel: 'stable', versionCode: 4 } });
    stable = manifest(5);
    await beta.check(); expect(beta.getSnapshot()).toMatchObject({ phase: 'available', manifest: { channel: 'stable', versionCode: 5 } });
  });
  it('compares the platform versions across feeds even when the prerelease is newer overall', async () => {
    const appImage = { ...manifest().artifacts.android!, filename: 'SoundSense.AppImage' };
    const stable: UpdateManifest = { ...manifest(4), platforms: { desktop: { version: '0.4.0', versionCode: 4 } }, artifacts: { 'linux-appimage': appImage } };
    const prerelease: UpdateManifest = { ...manifest(5), channel: 'beta', platforms: { desktop: { version: '0.3.0', versionCode: 3 } }, artifacts: { 'linux-appimage': appImage } };
    const updates = createUpdates({ http: { text: async url => signed(url.endsWith('beta.json') ? prerelease : stable) }, installed, platform: 'linux-appimage', publicKey, urls: feedUrls, receivePrereleases: true });
    await updates.check(); expect(updates.getSnapshot()).toMatchObject({ phase: 'available', manifest: { versionCode: 4 } });
  });
  it('uses the ordinary Windows installer when a newer prerelease only has a Linux build', async () => {
    const artifact = manifest().artifacts.android!;
    const stable: UpdateManifest = { ...manifest(4), artifacts: { 'windows-x64': { ...artifact, filename: 'SoundSense-setup.exe' } } };
    const prerelease: UpdateManifest = { ...manifest(5), channel: 'beta', artifacts: { 'linux-appimage': { ...artifact, filename: 'SoundSense.AppImage' } } };
    const updates = createUpdates({ http: { text: async url => signed(url.endsWith('beta.json') ? prerelease : stable) }, installed, platform: 'windows-x64', publicKey, urls: feedUrls, receivePrereleases: true });
    await updates.check();
    expect(updates.getSnapshot()).toMatchObject({ phase: 'available', manifest: { versionCode: 4 } });
  });
  it('uses the verified feed if the other is offline or invalid', async () => {
    let betaBroken = true;
    const updates = createUpdates({ http: { async text(url) {
      if (url.endsWith('beta.json')) return betaBroken ? '{}' : signed({ ...manifest(4), channel: 'beta' });
      if (!betaBroken) throw Error('Offline');
      return signed();
    } }, installed, platform: 'android', publicKey, urls: feedUrls, receivePrereleases: true });
    await updates.check(); expect(updates.getSnapshot()).toMatchObject({ phase: 'available', manifest: { versionCode: 2 } });
    betaBroken = false;
    await updates.check(); expect(updates.getSnapshot()).toMatchObject({ phase: 'available', manifest: { versionCode: 4 } });
  });
  it('waits for ordinary releases to catch up after opt-out and never offers a downgrade', async () => {
    let ordinaryVersion = 2;
    const text = vi.fn(async (url: string) => signed(url.endsWith('beta.json') ? { ...manifest(4), channel: 'beta' } : manifest(ordinaryVersion)));
    const installer = { download: vi.fn(async () => 'token'), install: vi.fn(async () => 'opened' as const) };
    const updates = createUpdates({ http: { text }, installed: { version: '0.4.0', versionCode: 4 }, platform: 'android', publicKey, urls: feedUrls, receivePrereleases: true, installer });
    await updates.check(); expect(updates.getSnapshot().phase).toBe('current');
    text.mockClear(); await updates.setReceivePrereleases(false);
    expect(text.mock.calls.map(call => call[0])).toEqual(feedUrls('stable'));
    expect(updates.getSnapshot()).toMatchObject({ phase: 'behind', manifest: { versionCode: 2 } });
    await updates.download(); await updates.install();
    expect(installer.download).not.toHaveBeenCalled(); expect(installer.install).not.toHaveBeenCalled();
    ordinaryVersion = 4;
    await updates.check(); expect(updates.getSnapshot().phase).toBe('current');
    ordinaryVersion = 5;
    await updates.check(); expect(updates.getSnapshot()).toMatchObject({ phase: 'available', manifest: { versionCode: 5 } });
  });
  it('discards an in-flight prerelease download after opting out and offers the stable build', async () => {
    let finish!: (value: string) => void, signal!: AbortSignal;
    const installer = { download: vi.fn((_artifact, _progress, abort: AbortSignal) => { signal = abort; return new Promise<string>(resolve => finish = resolve); }), install: vi.fn(async () => 'opened' as const) };
    const updates = createUpdates({ http: { text: async url => signed(url.endsWith('beta.json') ? { ...manifest(4), channel: 'beta' } : manifest(2)) }, installed, platform: 'android', publicKey, urls: feedUrls, receivePrereleases: true, installer });
    await updates.check(); const pending = updates.download();
    await updates.setReceivePrereleases(false);
    expect(signal.aborted).toBe(true);
    finish('beta-token'); await pending; await updates.install();
    expect(installer.install).not.toHaveBeenCalled();
    expect(updates.getSnapshot()).toMatchObject({ phase: 'available', manifest: { versionCode: 2 } });
  });
  it('ignores a prerelease response that arrives after opting out during a check', async () => {
    let finish!: (value: string) => void, signal: AbortSignal | undefined;
    const updates = createUpdates({ http: { async text(url, abort) {
      if (url.endsWith('stable.json')) return signed();
      signal = abort;
      return new Promise<string>(resolve => finish = resolve);
    } }, installed, platform: 'android', publicKey, urls: feedUrls, receivePrereleases: true });
    const pending = updates.check();
    await updates.setReceivePrereleases(false);
    expect(signal?.aborted).toBe(true);
    finish(signed({ ...manifest(4), channel: 'beta' })); await pending;
    expect(updates.getSnapshot()).toMatchObject({ phase: 'available', manifest: { versionCode: 2 } });
  });
  it('offers a release only to the platforms it changed', async () => {
    const appImage = { filename: 'SoundSense.AppImage', sha256: 'cd'.repeat(32), size: 99, urls: ['https://mirror.test/SoundSense.AppImage'] };
    // Android-only 0.3.0: the desktop app stays at 0.2.0 with its own build and changelog.
    const release: UpdateManifest = { ...manifest(3), desktopNotes: { ru: ['ПК'], en: ['Desktop'] }, platforms: { android: { version: '0.3.0', versionCode: 3 }, desktop: { version: '0.2.0', versionCode: 2 } }, artifacts: { ...manifest(3).artifacts, 'linux-appimage': appImage } };
    const check = async (platform: 'android' | 'linux-appimage', code: number) => { const updates = createUpdates({ http: { text: async () => signed(release) }, installed: { version: `0.${code}.0`, versionCode: code }, platform, publicKey, urls: () => ['https://release.test/stable.json'] }); await updates.check(); return updates.getSnapshot(); };
    expect(await check('android', 2)).toMatchObject({ phase: 'available', manifest: { version: '0.3.0', notes: { en: ['Fixes'] } } });
    expect(await check('linux-appimage', 2)).toMatchObject({ phase: 'current', manifest: { version: '0.2.0', versionCode: 2, notes: { en: ['Desktop'] } } });
    expect(await check('linux-appimage', 1)).toMatchObject({ phase: 'available', manifest: { version: '0.2.0' }, total: 99 });
    // A platform version newer than the release itself is not valid.
    await expect(verifyUpdate(signed({ ...release, platforms: { desktop: { version: '0.4.0', versionCode: 4 } } }), publicKey)).rejects.toMatchObject({ code: 'invalid' });
  });
  it('accepts the signed payload but rejects changes to the release or signer', async () => {
    expect(await verifyUpdate(signed(), publicKey)).toEqual(manifest());
    const tampered = JSON.parse(signed()); tampered.payload = Buffer.from(JSON.stringify(manifest(99))).toString('base64');
    await expect(verifyUpdate(JSON.stringify(tampered), publicKey)).rejects.toMatchObject({ code: 'signature' });
    const stranger = generateKeyPairSync('ed25519').publicKey.export({ type: 'spki', format: 'der' }).subarray(-32).toString('hex');
    await expect(verifyUpdate(signed(), stranger)).rejects.toMatchObject({ code: 'signature' });
  });
  it('accepts a signed manifest with a future Windows x64 installer', async () => {
    const value = manifest();
    value.artifacts['windows-x64'] = { ...value.artifacts.android!, filename: 'SoundSense-setup.exe', urls: ['https://mirror.test/SoundSense-setup.exe'] };
    expect(await verifyUpdate(signed(value), publicKey)).toEqual(value);
  });
  it('rejects unsafe artifact URLs even in an authentic manifest', async () => {
    const value = manifest(); value.artifacts.android!.urls = ['http://mirror.test/unsafe.apk'];
    await expect(verifyUpdate(signed(value), publicKey)).rejects.toMatchObject({ code: 'invalid' });
  });
  it('tries mirrors sequentially after network and signature failures', async () => {
    const text = vi.fn(async (url: string) => { if (url.includes('offline')) throw Error('Offline'); if (url.includes('hacked')) return '{}'; return signed(); });
    const updates = createUpdates({ http: { text }, installed: { version: '0.1.0', versionCode: 1 }, platform: 'android', publicKey, urls: () => ['https://offline.test/stable.json', 'https://hacked.test/stable.json', 'https://backup.test/stable.json'] });
    await updates.check(); expect(text.mock.calls.map(call => call[0])).toEqual(['https://offline.test/stable.json', 'https://hacked.test/stable.json', 'https://backup.test/stable.json']);
    expect(updates.getSnapshot()).toMatchObject({ phase: 'available', manifest: { versionCode: 2 }, source: 'https://backup.test/stable.json' });
  });
  it('remembers the highest authenticated version across restarts and rejects rollback', async () => {
    const data = new Map<string, string>(), storage = { getItem: (key: string) => data.get(key) ?? null, setItem: (key: string, value: string) => { data.set(key, value); } };
    const options = { installed: { version: '0.1.0', versionCode: 1 }, platform: 'android' as const, publicKey, storage, urls: () => ['https://release.test/stable.json'] };
    const first = createUpdates({ ...options, http: { text: async () => signed(manifest(3)) } }); await first.check();
    const next = createUpdates({ ...options, http: { text: async () => signed(manifest(2)) } }); await next.check(); expect(next.getSnapshot()).toMatchObject({ phase: 'error', error: 'rollback' });
  });
  it('passes only verified artifacts to the installer and requires a separate installation action', async () => {
    const download = vi.fn(async (_artifact, progress) => { progress(1234); return 'opaque-native-token'; }), install = vi.fn(async () => 'permission' as const);
    const options = { installed: { version: '0.1.0', versionCode: 1 }, platform: 'android' as const, publicKey, urls: () => ['https://release.test/stable.json'], installer: { download, install } };
    const bad = createUpdates({ ...options, http: { text: async () => '{}' } }); await bad.check(); await bad.download(); await bad.install(); expect(download).not.toHaveBeenCalled(); expect(install).not.toHaveBeenCalled();
    const updates = createUpdates({ ...options, http: { text: async () => signed() } }); await updates.check(); await updates.download();
    expect(download.mock.calls[0]?.[0]).toEqual(manifest().artifacts.android); expect(updates.getSnapshot()).toMatchObject({ phase: 'ready', downloaded: 1234 }); expect(install).not.toHaveBeenCalled();
    await updates.check(); expect(updates.getSnapshot().phase).toBe('ready');
    await updates.install(); expect(install).toHaveBeenCalledWith('opaque-native-token'); expect(updates.getSnapshot().phase).toBe('permission');
    await updates.check(); expect(updates.getSnapshot().phase).toBe('permission');
  });
  it('cancels an in-flight download without surfacing stale completion as ready', async () => {
    let finish!: (value: string) => void;
    const updates = createUpdates({ http: { text: async () => signed() }, installed: { version: '0.1.0', versionCode: 1 }, platform: 'android', publicKey, urls: () => ['https://release.test/stable.json'], installer: { download: () => new Promise(resolve => finish = resolve), install: async () => 'opened' } });
    await updates.check(); const pending = updates.download(); updates.cancel(); finish('unused'); await pending;
    expect(updates.getSnapshot().phase).toBe('available');
  });
  it('reads the manifest through the GitHub API with the raw media type, then jsDelivr, then raw.githubusercontent.com', async () => {
    const { releaseFileUrls, repositoryHeaders } = await import('../../../../src/core/system/repository');
    const urls = releaseFileUrls('stable.json');
    expect(urls.map(url => new URL(url).hostname)).toEqual(['api.github.com', 'fastly.jsdelivr.net', 'raw.githubusercontent.com']);
    expect(repositoryHeaders(urls[0]!)).toEqual({ Accept: 'application/vnd.github.raw' }); expect(repositoryHeaders(urls[1]!)).toBeUndefined();
    const text = vi.fn(async () => { throw new Error('blocked'); });
    const updates = createUpdates({ http: { text }, installed: { version: '0.1.0', versionCode: 1 }, platform: 'android', urls: () => urls });
    await updates.check(); expect(text.mock.calls.map(call => (call as unknown[])[2])).toEqual([{ headers: { Accept: 'application/vnd.github.raw' } }, undefined, undefined]);
  });
});
