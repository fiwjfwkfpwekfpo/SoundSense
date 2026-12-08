import type { SettingsApi } from '../api';
import { SETTINGS_STORAGE_KEY } from '../settings/settings';

export const LEGACY_RELEASE_CHANNEL_KEY = 'ss_release_channel';
const MIGRATED_KEY = 'ss_unified_release_settings';
const betaOptions = ['beatPulse', 'beatParticles', 'liveCovers', 'liveCoversYandex'] as const;
const newOptions = ['receivePrereleases', 'plugins', 'debugTools', 'debugWebView'] as const;

type MigrationStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> & {
  flush?(keys: readonly string[]): Promise<void>;
};

function isLegacyChannel(value: unknown): value is 'stable' | 'beta' {
  return value === 'stable' || value === 'beta';
}

function readOldSettings(value: string | null): Record<string, unknown> {
  try {
    const data: unknown = JSON.parse(value ?? '{}');
    if (data && typeof data === 'object' && !Array.isArray(data)) return data as Record<string, unknown>;
  } catch { /* Invalid settings contain no saved choices. */ }
  return {};
}

/** Returns whether the native copy of the old channel can safely be removed. */
export async function migrateReleaseSettings(settings: SettingsApi, storage?: MigrationStorage, options: {
  browserChannel?: string | null;
  readNativeChannel?(): Promise<string | undefined>;
  canPersist?: boolean;
} = {}): Promise<boolean> {
  try {
    const canPersist = options.canPersist !== false;
    const storedChannel = storage?.getItem(LEGACY_RELEASE_CHANNEL_KEY);
    if (canPersist && storage?.getItem(MIGRATED_KEY) === '1') {
      if (storedChannel != null) storage.removeItem(LEGACY_RELEASE_CHANNEL_KEY);
      return true;
    }

    const old = readOldSettings(storage?.getItem(SETTINGS_STORAGE_KEY) ?? null);
    const nativeChannel = isLegacyChannel(options.browserChannel) || isLegacyChannel(storedChannel)
      ? undefined : await options.readNativeChannel?.();
    const oldFormat = newOptions.every(key => !(key in old));
    const betaHighWater = Number(storage?.getItem('ss_update_highest_seen_beta'));
    // Implicit desktop beta had no stored channel. A successful old updater check left a feed-specific counter.
    const hadOnlyBetaFeed = oldFormat && storage?.getItem('ss_update_highest_seen') === null
      && Number.isSafeInteger(betaHighWater) && betaHighWater > 0;
    const channel = [options.browserChannel, storedChannel, nativeChannel].find(isLegacyChannel)
      ?? (hadOnlyBetaFeed ? 'beta' : undefined);
    // Older builds stored all defaults together, even on stable, where these switches were hidden.
    const oldStableSettings = betaOptions.every(key => typeof old[key] === 'boolean')
      && typeof old.autoUpdateCheck === 'boolean' && oldFormat;
    if (channel || oldStableSettings) {
      const beta = channel === 'beta';
      settings.setMany({
        ...Object.fromEntries(betaOptions.map(key => [key, beta && old[key] !== false])),
        plugins: beta,
        receivePrereleases: beta,
        debugTools: false,
        debugWebView: false,
      });
      if (storage && canPersist) {
        await storage.flush?.([SETTINGS_STORAGE_KEY]);
        const persisted = readOldSettings(storage.getItem(SETTINGS_STORAGE_KEY));
        if ([...betaOptions, ...newOptions].some(key => persisted[key] !== settings.getSnapshot()[key])) return false;
      }
    }
    if (!storage || !canPersist) return false;
    storage.setItem(MIGRATED_KEY, '1');
    try { await storage.flush?.([MIGRATED_KEY]); }
    catch { storage.removeItem(MIGRATED_KEY); return false; }
    if (storedChannel != null || isLegacyChannel(options.browserChannel)) storage.removeItem(LEGACY_RELEASE_CHANNEL_KEY);
    return true;
  } catch { return false; }
}
