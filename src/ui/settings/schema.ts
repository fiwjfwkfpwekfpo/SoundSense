import { Capacitor } from '@capacitor/core';
import type { SettingDescriptor } from '../../core/registries';
import type { SettingsValues, SettingValue } from '../../core/types';
import { appearanceSchema, colorIds, motionGroups, motionIds, styleIds } from '../appearance/schema';
import type { AppearanceAxis } from '../appearance/schema';
import { desktop, isDesktop } from '../../platform/system/desktop';
import { DEFAULT_LYRICS_ORDER } from '../../core/lyrics/lyrics';
export type SettingSection = 'appearance' | 'home' | 'library' | 'playback' | 'sound' | 'dj' | 'lyrics' | 'files' | 'offline' | 'sync' | 'sources' | 'updates' | 'plugins' | 'debug';
export type SettingDefinition = SettingDescriptor;
/*
 * `load` marks follow the CPU time and memory measured with one setting on and everything else off.
 * 1–3: a few percent of one core, 4–7: noticeable on a weak phone or an old laptop, 8–10: gigabytes
 * of memory or several busy cores. A setting that changes nothing measurable has no mark.
 */
const djLoad = (values: SettingsValues) => values.djMode === 'light' ? 7 : 10;
const motionLoad = (values: SettingsValues) => ({ off: 0, minimal: 1, retro: 2, snappy: 2 } as Record<string, number>)[String(values.appearanceMotion)] ?? 3;
export const settingsSchema: readonly SettingDefinition[] = [
  ...(['style', 'colors', 'motion'] as const).flatMap(axis => {
    const title = axis[0]!.toUpperCase() + axis.slice(1);
    return [
      { key: `appearance${title}`, section: 'appearance' as const, type: 'appearance' as const, axis, default: axis === 'style' ? 'standard' : 'auto', sync: true, label: `appearance.axis.${axis}`, ...(axis === 'motion' ? { load: motionLoad } : {}) },
      { key: `appearance${title}Custom`, section: 'appearance' as const, type: 'text' as const, default: '', sync: true, label: `appearance.axis.${axis}`, hidden: true },
      { key: `appearance${title}Base`, section: 'appearance' as const, type: 'text' as const, default: axis === 'style' ? 'standard' : axis === 'colors' ? 'mono' : 'smooth', sync: true, label: `appearance.axis.${axis}`, hidden: true },
    ];
  }),
  { key: 'appearanceAutoSuggest', section: 'appearance', type: 'toggle', default: true, sync: true, label: 'appearance.autoSuggest' },
  ...motionGroups.map(group => ({ key: `motion${group[0]!.toUpperCase()}${group.slice(1)}`, section: 'appearance' as const, type: 'text' as const, default: 'auto', sync: true, label: `appearance.group.${group}`, hidden: true })),
  { key: 'motionSpeed', section: 'appearance', type: 'slider', default: appearanceSchema.speed.default, min: appearanceSchema.speed.min, max: appearanceSchema.speed.max, step: appearanceSchema.speed.step, sync: true, label: 'appearance.speed', hidden: true },
  { key: 'language', section: 'appearance', type: 'select', default: 'ru', sync: true, label: 'setting.language', options: [
    { value: 'ru', label: 'language.ru' }, { value: 'en', label: 'language.en' }] },
  // Per device: the phone always keeps the bottom bar.
  { key: 'navPosition', section: 'appearance', type: 'select', default: 'left', sync: false, hidden: !isDesktop(), label: 'setting.navPosition', since: '1.4.0', options: [
    { value: 'left', label: 'setting.navPosition.left' }, { value: 'bottom', label: 'setting.navPosition.bottom' }] },
  { key: 'fontSize', section: 'appearance', type: 'slider', default: 100, min: 85, max: 130, step: 5, sync: true, label: 'setting.fontSize', unit: 'common.percent' },
  { key: 'beatPulse', load: 2, section: 'appearance', type: 'toggle', default: false, sync: true, label: 'setting.beatPulse', hint: 'setting.beatPulseHint', since: '1.1.0' },
  { key: 'beatParticles', load: 5, section: 'appearance', type: 'toggle', default: false, sync: true, label: 'setting.beatParticles', hint: 'setting.beatParticlesHint', since: '1.1.0' },
  { key: 'liveCovers', load: 5, section: 'appearance', type: 'toggle', default: false, sync: true, label: 'setting.liveCovers', hint: 'setting.liveCoversHint', since: '1.1.0' },
  { key: 'liveCoversYandex', load: 5, section: 'appearance', type: 'toggle', default: false, sync: true, label: 'setting.liveCoversYandex', hint: 'setting.liveCoversYandexHint', since: '1.4.14' },
  { key: 'recommendations', section: 'home', type: 'toggle', default: true, sync: true, label: 'setting.recommendations', since: '0.6.0' },
  { key: 'discover', section: 'playback', type: 'slider', default: 0, min: 0, max: 50, step: 5, sync: true, label: 'setting.discover', hint: 'setting.discoverHint', unit: 'common.percent', since: '1.8.0' },
  { key: 'charts', section: 'home', type: 'toggle', default: true, sync: true, label: 'setting.charts', since: '0.6.0' },
  { key: 'chartYa', section: 'home', type: 'toggle', default: true, sync: true, label: 'setting.chartYa' },
  { key: 'chartSpotify', section: 'home', type: 'toggle', default: true, sync: true, label: 'setting.chartSpotify' },
  { key: 'chartSc', section: 'home', type: 'toggle', default: true, sync: true, label: 'setting.chartSc' },
  { key: 'chartDefault', section: 'home', type: 'select', default: 'ya', sync: true, label: 'setting.chartDefault', options: [
    { value: 'ya', label: 'source.ya' }, { value: 'spotify', label: 'source.spotify' }, { value: 'sc', label: 'source.sc' }] },
  { key: 'listeningStats', section: 'library', type: 'toggle', default: false, sync: true, label: 'setting.listeningStats', hint: 'setting.listeningStatsHint', since: '1.5.12' },
  { key: 'onboardingDone', section: 'home', type: 'toggle', default: false, sync: false, label: 'onboarding.skip', hidden: true },
  { key: 'backgroundPromptSeen', section: 'playback', type: 'toggle', default: false, sync: false, label: 'background.title', hidden: true },
  // Desktop only: what the window's close button does (asked on the first close).
  { key: 'closeAction', section: 'playback', type: 'select', default: 'ask', sync: false, hidden: !isDesktop(), label: 'setting.closeAction', hint: 'setting.closeActionHint', since: '1.4.18', options: [
    { value: 'ask', label: 'setting.closeAction.ask' }, { value: 'tray', label: 'setting.closeAction.tray' }, { value: 'quit', label: 'setting.closeAction.quit' }] },
  { key: 'haptics', section: 'playback', type: 'toggle', default: true, hidden: isDesktop(), sync: false, label: 'setting.haptics' },
  { key: 'waveform', load: 1, section: 'playback', type: 'toggle', default: true, sync: true, label: 'setting.waveform' },
  // Lyrics providers in priority order; "-id" = turned off. Edited in Settings → Sources.
  { key: 'mediaExtraAction', section: 'playback', type: 'select', default: 'shuffle', hidden: !Capacitor.isNativePlatform(), sync: false, label: 'media.extra', options: ['shuffle','repeat','forward','rewind'].map(value => ({ value, label: 'media.' + value })) },
  { key: 'exportFormat', section: 'files', type: 'select', default: 'original', sync: false, label: 'share.format', options: ['original','mp3','flac','opus'].map(value => ({ value, label: 'share.' + value })) },
  { key: 'translationLanguage', section: 'lyrics', type: 'select', default: 'auto', sync: true, label: 'lyrics.language', options: [{ value: 'auto', label: 'lyrics.interfaceLanguage' }, { value: 'en', label: 'language.en' }, { value: 'ru', label: 'language.ru' }] },
  { key: 'showTranslation', section: 'lyrics', type: 'toggle', default: false, sync: false, label: 'lyrics.translate', hidden: true },
  { key: 'translationOrder', section: 'lyrics', type: 'text', default: 'source,yandex,google,mymemory,lingva', sync: true, label: 'lyrics.methods', hidden: true },
  { key: 'lyricsOrder', section: 'lyrics', type: 'text', default: DEFAULT_LYRICS_ORDER, sync: true, label: 'lyricsSources.title', hidden: true },
  { key: 'lyricsSmooth', load: 2, section: 'lyrics', type: 'toggle', default: true, sync: true, label: 'setting.lyricsSmooth', since: '1.0.2' },
  { key: 'skipIntro', section: 'lyrics', type: 'toggle', default: false, sync: true, label: 'setting.skipIntro', hint: 'setting.skipIntroHint', since: '1.9.1' },
  { key: 'waveformZoom', load: 3, section: 'playback', type: 'toggle', default: true, sync: true, label: 'setting.waveformZoom', since: '0.6.0' },
  { key: 'waveformFixed', section: 'playback', type: 'toggle', default: true, sync: true, label: 'setting.waveformFixed', hint: 'setting.waveformFixedHint', since: '1.8.2' },
  { key: 'waveCacheLimit', section: 'files', type: 'slider', default: 32, min: 8, max: 128, step: 8, sync: false, label: 'setting.waveCacheLimit', unit: 'common.mb' },
  { key: 'crossfade', load: 1, section: 'sound', type: 'slider', default: 3, min: 0, max: 12, step: 1, sync: true, label: 'setting.crossfade', unit: 'common.seconds' },
  { key: 'sameAlbumGapless', section: 'sound', type: 'toggle', default: true, sync: true, label: 'setting.sameAlbumGapless', hidden: true },
  // Desktop only; the rows after the first appear when the mode is on.
  ...([['dj', false], ['djShuffle', true], ['djOrdered', true], ['djSkip', false]] as const).map(([key, value]) => ({ key, section: 'dj' as const, type: 'toggle' as const, default: value, sync: false, hidden: !desktop?.dj, ...(key === 'dj' ? { load: djLoad } : {}), label: `setting.${key}`, hint: `setting.${key}Hint`, since: '1.7.0' })),
  { key: 'djMode', load: djLoad, section: 'dj', type: 'select', default: 'full', sync: false, hidden: !desktop?.dj, label: 'setting.djMode', hint: 'setting.djModeHint', since: '1.8.0', options: [{ value: 'full', label: 'setting.djMode.full' }, { value: 'light', label: 'setting.djMode.light' }] },
  { key: 'autoUpdateCheck', section: 'updates', type: 'toggle', default: true, sync: false, label: 'update.autoCheck' },
  { key: 'receivePrereleases', section: 'updates', type: 'toggle', default: false, sync: false, label: 'update.receivePrereleases', hint: 'update.receivePrereleasesHint' },
  { key: 'plugins', section: 'plugins', type: 'toggle', default: false, sync: false, label: 'setting.plugins', hint: 'setting.pluginsHint' },
  { key: 'debugTools', load: 1, section: 'debug', type: 'toggle', default: false, sync: false, label: 'setting.debugTools', hint: 'setting.debugToolsHint' },
  { key: 'debugWebView', section: 'debug', type: 'toggle', default: false, sync: false, hidden: isDesktop(), label: 'setting.debugWebView', hint: 'setting.debugWebViewHint' },
  { key: 'debugDj', section: 'debug', type: 'toggle', default: false, sync: false, hidden: !desktop?.dj, label: 'setting.debugDj', hint: 'setting.debugDjHint' },
  { key: 'debugPanel', load: 2, section: 'debug', type: 'toggle', default: false, sync: false, label: 'setting.debugPanel', hint: 'setting.debugPanelHint' },
  ...(['search', 'load', 'lyrics', 'net', 'player', 'cache', 'sync', 'errors', 'other'] as const).map(id => ({ key: `debugShow${id[0]!.toUpperCase()}${id.slice(1)}`, section: 'debug' as const, type: 'toggle' as const, default: ['search', 'load', 'lyrics', 'errors'].includes(id), sync: false, label: `debugShow.${id}` })),
  { key: 'debugPanelCorner', section: 'debug', type: 'text', default: 'bottom-right', sync: false, hidden: true, label: 'setting.debugPanel' },
  { key: 'normalize', load: 1, section: 'sound', type: 'toggle', default: true, sync: true, label: 'setting.normalize', since: '1.0.0' },
  { key: 'autoCache', section: 'offline', type: 'toggle', default: true, sync: false, label: 'offline.automatic' },
  { key: 'wifiOnly', section: 'offline', type: 'toggle', default: true, sync: false, label: 'setting.wifiOnly' },
  { key: 'storageLimit', section: 'offline', type: 'slider', default: 4, min: 1, max: 32, step: 1, sync: false, label: 'setting.storageLimit', unit: 'common.gb' },
];
export const defaultSettings: SettingsValues = Object.fromEntries(settingsSchema.map(s => [s.key, s.default]));
export function validateSetting(definition: SettingDefinition, value: SettingValue): boolean {
  if (typeof value !== typeof definition.default) return false;
  if (definition.type === 'appearance' && ![...(definition.axis === 'style' ? styleIds : definition.axis === 'colors' ? colorIds : motionIds), 'custom', ...(definition.axis !== 'style' ? ['auto'] : [])].includes(String(value))) return false;
  if (motionGroups.some(group => `motion${group[0]!.toUpperCase()}${group.slice(1)}` === definition.key) && ![...motionIds, 'auto'].includes(String(value))) return false;
  if (definition.options && !definition.options.some(option => option.value === value)) return false;
  if (typeof value === 'number' && (!Number.isFinite(value) || value < (definition.min ?? -Infinity) || value > (definition.max ?? Infinity))) return false;
  if (typeof value === 'number' && definition.step && Math.abs((value - (definition.min ?? 0)) / definition.step - Math.round((value - (definition.min ?? 0)) / definition.step)) > 0.00001) return false;
  return true;
}
