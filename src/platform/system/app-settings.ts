import { Capacitor } from '@capacitor/core';
import { LEGACY_RELEASE_CHANNEL_KEY, migrateReleaseSettings } from '../../core/updates/release-settings';
import { createSettings } from '../../core/settings/settings';
import type { SettingsValues } from '../../core/types';
import { desktop } from './desktop';
import type { AppStorage } from '../storage/storage';
import { SystemUi } from './system-ui';

export function readLegacyReleaseChannel(): string | null {
  try { return globalThis.localStorage?.getItem(LEGACY_RELEASE_CHANNEL_KEY) ?? null; }
  catch { return null; }
}

export async function applyNativeDebugSettings(values: SettingsValues, discardLegacy = false): Promise<void> {
  if (!Capacitor.isNativePlatform()) return;
  await SystemUi.setDebugSettings({ tools: values.debugTools === true, webView: values.debugWebView === true, discardLegacy });
}

export async function initializeAppSettings(defaults: SettingsValues, storage?: AppStorage, browserChannel = readLegacyReleaseChannel()) {
  const settings = createSettings(defaults, storage);
  const native = Capacitor.isNativePlatform();
  const migrated = await migrateReleaseSettings(settings, storage, {
    browserChannel,
    readNativeChannel: native ? () => SystemUi.getLegacyReleaseChannel().then(value => value.channel) : undefined,
    // A native read failure can leave only WebView storage available for this launch.
    canPersist: !native && !desktop || !!storage?.flush,
  });
  if (migrated && browserChannel !== null) {
    try { globalThis.localStorage?.removeItem(LEGACY_RELEASE_CHANNEL_KEY); } catch { /* The native store has the migrated settings. */ }
  }
  await applyNativeDebugSettings(settings.getSnapshot(), migrated).catch(() => { /* Keep playback available when the native bridge is unavailable. */ });
  return settings;
}
