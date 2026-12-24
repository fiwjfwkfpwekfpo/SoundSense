import type { PluginSettingTab } from '../../core/plugins/types';
import type { IconName } from '../icons/Icon.svelte';

export type SettingsTab = PluginSettingTab | 'debug';

export const tabIcons: Record<SettingsTab, IconName> = {
  appearance: 'sun', playback: 'play', sound: 'sliders', sources: 'music', sync: 'share', storage: 'download', app: 'settings', debug: 'bell',
};
export const settingsTabs = Object.keys(tabIcons) as SettingsTab[];

export const tabGroups: readonly { id: string; tabs: readonly SettingsTab[] }[] = [
  { id: 'look', tabs: ['appearance', 'playback'] }, { id: 'music', tabs: ['sound', 'sources', 'sync'] }, { id: 'system', tabs: ['storage', 'app', 'debug'] },
];

/** Each section of the schema belongs to one tab. */
const sectionTabs: Record<string, SettingsTab> = {
  appearance: 'appearance', home: 'appearance', library: 'appearance', playback: 'playback', lyrics: 'playback', sound: 'sound', dj: 'sound', sources: 'sources',
  files: 'storage', offline: 'storage', sync: 'sync', updates: 'app', plugins: 'app', debug: 'debug',
};
export const tabOf = (section: string): SettingsTab => sectionTabs[section] ?? 'app';

/** What the search also finds besides the settings of the schema. */
export const searchExtras: readonly { key: string; label: string; tab: SettingsTab }[] = [
  { key: 'background', label: 'background.title', tab: 'playback' }, { key: 'soundPresets', label: 'settings.soundPresets', tab: 'sound' },
  { key: 'lyricsSources', label: 'lyricsSources.title', tab: 'playback' }, { key: 'lyricsMethods', label: 'lyrics.methods', tab: 'playback' }, { key: 'yandex', label: 'source.ya', tab: 'sources' },
  { key: 'waveCache', label: 'wave.cache', tab: 'storage' }, { key: 'offlineCache', label: 'cache.clear', tab: 'storage' },
  { key: 'updates', label: 'update.title', tab: 'app' }, { key: 'import', label: 'import.title', tab: 'app' }, { key: 'reset', label: 'settings.reset', tab: 'app' }, { key: 'diagnostics', label: 'diagnostics.title', tab: 'debug' },
];
