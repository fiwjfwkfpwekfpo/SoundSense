import { getContext, setContext } from 'svelte';
import type { AppApi } from '../../core/api';
import type { LibrarySnapshot, PlayerState, Playlist, Track } from '../../core/types';
import { SettingsStore } from '../settings/store.svelte';
import { Navigation } from './navigation.svelte';
import type { DebugTools } from '../../debug/runtime';
import type { Profiler } from '../../debug/profiler.svelte';
import type { Trace } from '../../debug/trace.svelte';
import { translate } from '../i18n';
import { joints, originalTime, playedLength, shownTime } from '../../core/audio/cuts';
import type { Cuts } from '../../core/audio/cuts';
import { formatTime, trackCount } from '../../core/format';
import { createAppearanceLoader } from '../appearance/loader';
import type { ColorPack, MotionGroup, MotionElement } from '../appearance/schema';
import { extractMusicLink } from '../../core/providers/links';
import type { SettingDescriptor, UiSlots } from '../../core/registries';
import type { ImportJob } from '../../core/importing/imports';
import type { EnvironmentState } from '../../core/system/environment';
import type { UpdateState } from '../../core/updates/updates';
import { defaultSettings } from '../settings/schema';
import { visibility } from './visibility.svelte';
import { isDesktop } from '../../platform/system/desktop';
const CONTEXT = Symbol('app-context'), NONE: Cuts = [];
export interface PlayerClock { position: number; at: number; playing: boolean; crossfade?: PlayerState['crossfade']; sleepTimer?: PlayerState['sleepTimer'] }
function clockOf(state: PlayerState): PlayerClock { return { position: state.position, at: performance.now(), playing: state.playing && !state.resolving, crossfade: state.crossfade, sleepTimer: state.sleepTimer }; }
/** True when two snapshots differ only in clock fields (position, crossfade progress, sleep countdown). */
export function sameStructure(a: PlayerState, b: PlayerState): boolean {
  if (a.queue !== b.queue || a.currentIndex !== b.currentIndex || a.trackId !== b.trackId || a.playing !== b.playing || a.shuffle !== b.shuffle || a.repeat !== b.repeat || a.transition !== b.transition || a.resolving !== b.resolving || a.notice !== b.notice) return false;
  if (!!a.crossfade !== !!b.crossfade || a.crossfade && (a.crossfade.from !== b.crossfade!.from || a.crossfade.to !== b.crossfade!.to || a.crossfade.duration !== b.crossfade!.duration)) return false;
  if (!!a.sleepTimer !== !!b.sleepTimer || a.sleepTimer && a.sleepTimer.endOfTrack !== b.sleepTimer!.endOfTrack) return false;
  return true;
}
export class UiModel {
  extensionRevision = $state(0);
  library = $state.raw<LibrarySnapshot>();
  /** Structural player state. Position-only ticks do not replace it (see `clock`). */
  player = $state.raw<PlayerState>();
  /** Fast-changing playback clock, updated on every player tick. */
  clock = $state.raw<PlayerClock>({ position: 0, at: 0, playing: false });
  /** Parts cut out of tracks. The clock keeps the original time; `position`, `length` and `seek` do without the cuts. */
  trims = $state.raw<Readonly<Record<string, Cuts>>>({});
  cuts(trackId = this.player?.trackId ?? ''): Cuts { return this.trims[trackId] ?? NONE; }
  shown(position: number): number { return shownTime(this.cuts(), position); }
  get position(): number { return this.shown(this.clock.position); }
  length(track: Track): number { return playedLength(this.cuts(track.id), track.duration); }
  /** Places of the playing track where a part is cut out, as shares of its length. */
  joints = $derived.by((): readonly number[] => this.track ? joints(this.cuts(this.track.id), this.track.duration) : []);
  /** How much is cut out of a track, as text; empty for a whole track. */
  trimmed(track: Track): string { return this.cuts(track.id).length ? this.t('trim.removed', { time: formatTime(Math.max(1, Math.round(track.duration - this.length(track)))) }) : ''; }
  seek(seconds: number) { this.api.player.seek(originalTime(this.cuts(), seconds)); }
  settings: SettingsStore;
  readonly appearanceLoader = createAppearanceLoader();
  appearance = $state.raw(this.appearanceLoader.resolve(defaultSettings));
  colorTransition = $state.raw<{ id: number; from: ColorPack; duration: number; transitionId?: number }>();
  appearanceEditors = $state({
    style: { editing: false, draft: '', error: '', scrollTop: 0 },
    colors: { editing: false, draft: '', error: '', scrollTop: 0 },
    motion: { editing: false, draft: '', error: '', scrollTop: 0, targets: {} as Partial<Record<MotionGroup, MotionElement>> },
  });
  nav = new Navigation();
  profiler?: Profiler;
  /** Clock and beat trace from the Diagnostics screen. */
  trace?: Trace;
  toast = $state('');
  toastAction = $state<(() => void) | null>(null);
  toastLabel = $state('');
  environment = $state.raw<EnvironmentState>();
  importJob = $state.raw<ImportJob | null>(null);
  updateState = $state.raw<UpdateState>();
  /** Service that actually streams each recently prepared track (it can differ from the track's own source). */
  streams = $state.raw<Readonly<Record<string, string>>>({});
  recommendationState = $state.raw<import('../../core/library/recommendations').RecommendationState>();
  audioState = $state.raw<import('../../core/audio/audio-settings').AudioSettingsState>();
  offlineState = $state.raw<import('../../core/library/offline').OfflineState>();
  /** Desktop: tabs on the left (default) or at the bottom, as chosen in Settings → Appearance. */
  sideNav = $derived.by(() => isDesktop() && this.settings.values.navPosition !== 'bottom');
  private cached: ReadonlySet<string> = new Set();
  /** The same set while its contents are the same: download progress arrives many times a second. */
  cachedTracks = $derived.by(() => {
    const ids = (this.offlineState?.entries ?? []).filter(entry => entry.state === 'complete' && entry.manual === false).map(entry => entry.id);
    return ids.length === this.cached.size && ids.every(id => this.cached.has(id)) ? this.cached : this.cached = new Set(ids);
  });
  pendingMatch = $state<{ index: number; kind: 'uncertain' | 'missing' } | null>(null);
  scrollElement = $state<HTMLElement>();
  private toastTimer: ReturnType<typeof setTimeout> | undefined;
  private subscriptions: (() => void)[];
  constructor(readonly api: AppApi, readonly debug?: DebugTools) {
    this.library = api.library.getSnapshot(); this.player = api.player.getSnapshot(); this.clock = clockOf(this.player);
    this.settings = new SettingsStore(api.settings, () => api.extensions.settings.list());
    this.appearance = this.appearanceLoader.resolve(this.settings.values);
    if (debug) {
      this.profiler = new debug.Profiler(api, () => ({ route: this.nav.state.route.name, overlay: this.nav.overlay ?? '', settings: this.settings.values }));
      this.trace = new debug.Trace(api, () => ({ settings: this.settings.values, streams: this.streams, motion: this.appearance.groups.general.duration }));
    }
    this.environment = api.environment.getSnapshot(); this.importJob = api.imports.getSnapshot();
    let previousPhase = this.importJob?.phase;
    this.subscriptions = [api.extensions.events.on('registry:change', () => this.extensionRevision++), api.extensions.events.on('source:resolve', result => { if (result.outcome !== 'selected' || this.streams[result.trackId] === result.provider) return; const next = { ...this.streams, [result.trackId]: result.provider }; const keys = Object.keys(next); if (keys.length > 50) delete next[keys[0]!]; this.streams = next; }), api.environment.subscribe(state => this.environment = state), api.imports.subscribe(job => {
      this.importJob = job;
      if (job?.phase === 'done' && previousPhase !== 'done') this.notify('import.finished', undefined, () => this.nav.go({ name: 'import' }));
      previousPhase = job?.phase;
    }),api.library.subscribe(data => this.library = data), api.player.subscribe(state => this.acceptPlayer(state))];
    // Plain text from plugins (already prefixed with the plugin's name).
    if (api.plugins) {
      const notify = (event: Event) => this.notify(String((event as CustomEvent).detail ?? '').slice(0, 260));
      window.addEventListener('app:notify', notify);
      this.subscriptions.push(() => window.removeEventListener('app:notify', notify));
    }
    this.subscriptions.push($effect.root(() => { $effect(() => { if (!visibility.hidden) this.clock = clockOf(api.player.getSnapshot()); }); }));
    if (api.trims) { this.trims = api.trims.getSnapshot(); this.subscriptions.push(api.trims.subscribe(value => this.trims = value)); }
    if (api.audioSettings) { this.audioState = api.audioSettings.getSnapshot(); this.subscriptions.push(api.audioSettings.subscribe(value => this.audioState = value)); }
    if (api.offline) { this.offlineState = api.offline.getSnapshot(); this.subscriptions.push(api.offline.subscribe(value => this.offlineState = value)); }
    if (api.recommendations) { this.recommendationState = api.recommendations.getSnapshot(); this.subscriptions.push(api.recommendations.subscribe(value => this.recommendationState = value)); }
    if (api.updates) { this.updateState = api.updates.getSnapshot(); this.subscriptions.push(api.updates.subscribe(value => { this.updateState = value; this.followUpdate(value); })); }
  }
  private acceptPlayer(state: PlayerState) {
    const previous = this.player, tick = !!previous && sameStructure(previous, state);
    // Nobody sees the clock of a hidden window: about once a second and on seeks is enough there.
    if (tick && visibility.hidden && Math.abs(state.position - this.clock.position) < .9) return;
    this.clock = clockOf(state);
    // Ticks only move the clock. Replacing `player` would re-run every
    // component that reads queue, flags, or the active track 12 times a second.
    if (tick) return;
    if (state.notice && state.notice.id !== previous?.notice?.id) this.notify(state.notice.key, { from: this.t(`source.${state.notice.from ?? 'sc'}`), to: this.t(`source.${state.notice.to ?? 'yt'}`) });
    this.player = state;
  }
  contributions<K extends keyof UiSlots>(slot: K): readonly UiSlots[K][] { void this.extensionRevision; return this.api.extensions.ui.list(slot); }
  get settingDefinitions(): readonly SettingDescriptor[] { void this.extensionRevision; return this.api.extensions.settings.list(); }
  get locale(): string { return String(this.settings.values.language ?? 'ru'); }
  get track(): Track | undefined { const snapshot = this.library; return snapshot && this.player?.trackId ? this.api.library.getTrack(this.player.trackId) : undefined; }
  t = (key: string, params?: Record<string, string | number>) => translate(this.locale, key, params);
  count = (n: number) => trackCount(n, this.locale);
  playlistTitle = (playlist: Playlist) => playlist.titleKey ? this.t(playlist.titleKey) : playlist.title;
  notify(key: string, params?: Record<string, string | number>, action: (() => void) | null = null, label = 'import.openResult', ms = 2600) {
    this.toast = this.t(key, params); this.toastAction = action; this.toastLabel = this.t(label); clearTimeout(this.toastTimer);
    this.toastTimer = setTimeout(() => this.hideToast(), ms);
  }
  private hideToast() { clearTimeout(this.toastTimer); this.toast = ''; }
  /** Something was taken away: says so and offers to put it back. */
  private undoable(key: string, undo: () => void) { this.notify(key, undefined, () => { this.hideToast(); undo(); }, 'common.undo', 5000); }
  /** Download the offered update and open the system installer as soon as it is verified. */
  private autoInstall = false;
  installUpdate() {
    const updates = this.api.updates; if (!updates) return;
    this.autoInstall = true; this.notify('update.phase.downloading');
    void updates.download();
  }
  private followUpdate(state: UpdateState) {
    if (!this.autoInstall) return;
    if (state.phase === 'ready') { this.autoInstall = false; void this.api.updates?.install(); }
    else if (state.phase === 'permission' || state.phase === 'error') { this.autoInstall = false; this.notify(state.phase === 'error' ? `update.error.${state.error ?? 'download'}` : 'update.phase.permission', undefined, () => this.nav.go({ name: 'updates' })); }
    else if (state.phase !== 'downloading') this.autoInstall = false;
  }
  like(track: Track) {
    this.api.library.setLiked(track.id, !track.liked); this.api.haptics.pulse();
    if (track.liked) this.undoable('track.unliked', () => this.api.library.setLiked(track.id, true));
    else if (this.toast === this.t('track.unliked')) this.hideToast();
  }
  removeFromPlaylist(playlistId: string, trackId: string) {
    const at = this.api.library.getSnapshot().playlists.find(playlist => playlist.id === playlistId)?.trackIds.indexOf(trackId) ?? -1;
    this.api.library.removeFromPlaylist(playlistId, trackId);
    if (at >= 0) this.undoable('playlist.trackRemoved', () => this.api.library.addToPlaylist(playlistId, trackId, at));
  }
  /** Takes one entry, or everything that is left, out of the queue. */
  removeFromQueue(entryId?: string) {
    const { player } = this.api, before = player.getSnapshot().queue;
    if (entryId) player.remove(entryId); else player.clearUpcoming();
    if (!player.setUpcoming) return;
    this.undoable(entryId ? 'queue.removed' : 'queue.cleared', () => {
      const { queue, currentIndex } = player.getSnapshot(), at = before.findIndex(entry => entry.id === queue[currentIndex]?.id), known = new Set(before.map(entry => entry.id));
      if (at >= 0) player.setUpcoming!([...before.slice(at + 1), ...queue.slice(currentIndex + 1).filter(entry => !known.has(entry.id))]);
    });
  }
  get volume(): number { return Math.max(0, Math.min(1, this.audioState?.global.volume ?? 1)); }
  setVolume(value: number) { this.api.audioSettings?.set('volume', Math.round(Math.max(0, Math.min(1, value)) * 100) / 100); }
  private audible = 1;
  toggleMute() { if (this.volume > 0) { this.audible = this.volume; this.setVolume(0); } else this.setVolume(this.audible); this.showVolume(); }
  changeVolume(step: number) { this.setVolume(this.volume + step); this.showVolume(); }
  private showVolume() { if (this.api.audioSettings) this.notify('audio.volumeNow', { percent: Math.round(this.volume * 100) }, null, undefined, 1200); }
  openSearch() { this.nav.collapse(); this.nav.go({ name: 'search' }, true); }
  play(ids: readonly string[], index = 0) {
    const track = this.api.library.getTrack(ids[index] ?? '');
    if (!track) return;
    this.api.player.play(ids, index);
  }
  async openLink(text: string) {
    const parsed = extractMusicLink(text);
    if (!parsed) { this.nav.go({ name: 'import', link: text }); return; }
    try {
      const link = await this.api.imports.resolveLink(parsed);
      this.settings.set('onboardingDone', true);
      if (link.kind === 'track') { const id = await this.api.imports.openTrack(link); this.play([id]); this.nav.open('player'); }
      else this.nav.go({ name: 'import', link: link.url, source: link.source });
    } catch { this.notify('search.failed'); }
  }
  dispose() { this.profiler?.stop(); this.trace?.dispose(); this.subscriptions.forEach(fn => fn()); this.settings.dispose(); clearTimeout(this.toastTimer); }
}
export function provideModel(model: UiModel): void { setContext(CONTEXT, model); }
export function useModel(): UiModel { return getContext<UiModel>(CONTEXT); }
