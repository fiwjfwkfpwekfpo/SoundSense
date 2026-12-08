import { describe, expect, it, vi } from 'vitest';
import { LEGACY_RELEASE_CHANNEL_KEY, migrateReleaseSettings } from '../../../../src/core/updates/release-settings';
import { createSettings, SETTINGS_STORAGE_KEY } from '../../../../src/core/settings/settings';
import type { SettingsValues } from '../../../../src/core/types';

const defaults: SettingsValues = {
  beatPulse: false,
  beatParticles: false,
  liveCovers: false,
  liveCoversYandex: false,
  plugins: false,
  receivePrereleases: false,
  debugTools: false,
  debugWebView: false,
  autoUpdateCheck: true,
};

function fixture(channel?: string, previous: SettingsValues = {}) {
  const data = new Map<string, string>([[SETTINGS_STORAGE_KEY, JSON.stringify(previous)]]);
  if (channel) data.set(LEGACY_RELEASE_CHANNEL_KEY, channel);
  const storage = {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => data.set(key, value),
    removeItem: (key: string) => data.delete(key),
  };
  return { storage, settings: createSettings(defaults, storage) };
}

describe('migration from stable and beta build settings', () => {
  it('disables experimental capabilities on stable and keeps unrelated settings', async () => {
    const { storage, settings } = fixture('stable', { beatPulse: true, liveCovers: true, autoUpdateCheck: false, debugTools: true });

    expect(await migrateReleaseSettings(settings, storage)).toBe(true);

    expect(settings.getSnapshot()).toEqual({ ...defaults, autoUpdateCheck: false });
    expect(storage.getItem(LEGACY_RELEASE_CHANNEL_KEY)).toBeNull();
  });

  it('inherits beta defaults and explicit choices without enabling debug tools', async () => {
    const { storage, settings } = fixture('beta', { beatPulse: false, liveCovers: true, debugTools: true, debugWebView: true });

    expect(await migrateReleaseSettings(settings, storage)).toBe(true);

    expect(settings.getSnapshot()).toEqual({
      ...defaults, beatParticles: true, liveCovers: true, liveCoversYandex: true, plugins: true, receivePrereleases: true,
    });
    expect(storage.getItem(LEGACY_RELEASE_CHANNEL_KEY)).toBeNull();
  });

  it('uses the native choice when the old WebView did not save its default beta setting', async () => {
    const { storage, settings } = fixture();

    expect(await migrateReleaseSettings(settings, storage, { readNativeChannel: async () => 'beta' })).toBe(true);

    expect(settings.getSnapshot().receivePrereleases).toBe(true);
    expect(settings.getSnapshot().plugins).toBe(true);
  });

  it('recovers implicit desktop beta from the previous verified update feed', async () => {
    const { storage, settings } = fixture(undefined, { liveCovers: false });
    storage.setItem('ss_update_highest_seen_beta', '420');

    await migrateReleaseSettings(settings, storage);

    expect(settings.getSnapshot()).toEqual({
      ...defaults, beatPulse: true, beatParticles: true, liveCoversYandex: true, plugins: true, receivePrereleases: true,
    });
  });

  it.each([
    { stable: '425', beta: '420', previous: {} },
    { stable: null, beta: '0', previous: {} },
    { stable: null, beta: '420', previous: { receivePrereleases: false } },
  ])('does not infer beta from ambiguous or current preferences', async ({ stable, beta, previous }) => {
    const { storage, settings } = fixture(undefined, previous as SettingsValues);
    if (stable) storage.setItem('ss_update_highest_seen', stable);
    storage.setItem('ss_update_highest_seen_beta', beta);

    await migrateReleaseSettings(settings, storage);

    expect(settings.getSnapshot()).toEqual(defaults);
  });

  it('prefers the browser choice saved before native storage was opened', async () => {
    const { storage, settings } = fixture('stable');
    const native = vi.fn(async () => 'stable');

    await migrateReleaseSettings(settings, storage, { browserChannel: 'beta', readNativeChannel: native });

    expect(native).not.toHaveBeenCalled();
    expect(settings.getSnapshot().receivePrereleases).toBe(true);
  });

  it('recognizes settings saved with the implicit stable defaults', async () => {
    const { storage, settings } = fixture(undefined, {
      beatPulse: true, beatParticles: true, liveCovers: true, liveCoversYandex: true, autoUpdateCheck: true,
    });

    await migrateReleaseSettings(settings, storage);

    expect(settings.getSnapshot()).toEqual(defaults);
  });

  it('leaves explicit unified settings as configured when there is no legacy channel', async () => {
    const { storage, settings } = fixture(undefined, { beatPulse: true, debugTools: true });

    await migrateReleaseSettings(settings, storage);

    expect(settings.getSnapshot()).toEqual({ ...defaults, beatPulse: true, debugTools: true });
  });

  it.each(['stable', 'beta'])('never reapplies %s preferences after migration', async channel => {
    const { storage, settings } = fixture(channel);
    await migrateReleaseSettings(settings, storage);
    settings.setMany({ beatPulse: channel === 'stable', plugins: false, receivePrereleases: false, debugTools: true });
    // A prior crash can leave an obsolete native copy. Startup only removes it.
    const readNativeChannel = vi.fn(async () => channel);
    const restarted = createSettings(defaults, storage);

    expect(await migrateReleaseSettings(restarted, storage, { readNativeChannel })).toBe(true);

    expect(readNativeChannel).not.toHaveBeenCalled();
    expect(restarted.getSnapshot()).toEqual(settings.getSnapshot());
  });

  it('retains the old channel if the new preferences cannot be flushed', async () => {
    const { storage, settings } = fixture('beta');
    const unavailable = { ...storage, flush: async () => { throw new Error('disk unavailable'); } };

    expect(await migrateReleaseSettings(settings, unavailable)).toBe(false);
    expect(storage.getItem(LEGACY_RELEASE_CHANNEL_KEY)).toBe('beta');
    expect(settings.getSnapshot().receivePrereleases).toBe(true);
  });

  it('defers cleanup when the native store is temporarily unavailable', async () => {
    const { storage, settings } = fixture('beta', { beatPulse: false });

    expect(await migrateReleaseSettings(settings, storage, { canPersist: false })).toBe(false);
    expect(storage.getItem(LEGACY_RELEASE_CHANNEL_KEY)).toBe('beta');
    expect(settings.getSnapshot().beatPulse).toBe(false);
    expect(settings.getSnapshot().receivePrereleases).toBe(true);

    const recovered = createSettings(defaults, storage);
    expect(await migrateReleaseSettings(recovered, storage)).toBe(true);
    expect(storage.getItem(LEGACY_RELEASE_CHANNEL_KEY)).toBeNull();
    expect(recovered.getSnapshot()).toEqual(settings.getSnapshot());
  });
});
