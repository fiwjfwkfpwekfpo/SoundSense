import type { LibraryApi, PlayerApi, SettingsApi } from '../api';
import type { AudioEngine, AudioSlot } from '../audio/audio-engine';
import { playbackFailureReason } from '../audio/audio-engine';
import type { DiagnosticsApi } from '../diagnostics/diagnostics';
import { errorDetails } from '../diagnostics/diagnostics';
import type { Operation } from '../diagnostics/operation';
import { gaveUp, startLoad, streamFailed } from '../diagnostics/operation';
import { planCrossfade, remainingOverlap, waveLevels, wavePart } from '../audio/crossfade';
import { engineCuts, firstSecond, landing, lastSecond, playedLength, shownTime } from '../audio/cuts';
import type { Cuts } from '../audio/cuts';
import type { TrimsApi } from '../library/trims';
import { processingPitch, processingRate } from '../audio/audio-settings';
import type { PlayerState, QueueEntry } from '../types';
const NO_WAVE: readonly number[] = [];

const PLAYER_STORAGE_KEY = 'ss_player_v2', POSITION_STORAGE_KEY = 'ss_player_position_v1';
/** A real transport. Media clocks, not UI timers, determine playback position. */
export function createPlayer(library: LibraryApi, settings: SettingsApi, audio: AudioEngine, storage?: Pick<Storage, 'getItem' | 'setItem'>, diagnostics?: DiagnosticsApi, processing?: import('../audio/audio-settings').AudioSettingsApi, mixer?: import('../dj/dj').Mixer, trims?: TrimsApi, intro?: (trackId: string) => number | undefined): PlayerApi {
  let sequence = 0, generation = 0, transitionId = 0, noticeId = 0, buffering = 0, disposed = false;
  const entry = (trackId: string): QueueEntry => ({ id: `queue-${++sequence}`, trackId });
  let originalOrder: readonly QueueEntry[] | null = null;
  let state: PlayerState = { queue: [], currentIndex: -1, trackId: null, position: 0, playing: false, shuffle: false, repeat: 'off' };
  try {
    const saved = JSON.parse(storage?.getItem(PLAYER_STORAGE_KEY) ?? 'null');
    if (saved && Array.isArray(saved.queue) && Number.isInteger(saved.currentIndex) && saved.queue[saved.currentIndex]?.trackId === saved.trackId && library.getTrack(saved.trackId) && Number.isFinite(saved.position)) {
      // Tracks that are gone from the library leave the queue; the rest of it stays.
      const current = saved.queue[saved.currentIndex], queue: QueueEntry[] = saved.queue.filter((item: QueueEntry) => typeof item?.id === 'string' && library.getTrack(item.trackId));
      if (saved.shuffle === true && Array.isArray(saved.order)) { const byId = new Map(queue.map(item => [item.id, item])); originalOrder = saved.order.flatMap((id: string) => byId.get(id) ?? []); }
      state = { ...state, queue, trackId: saved.trackId, currentIndex: queue.indexOf(current), position: Math.max(0, Math.min(saved.position, library.getTrack(saved.trackId)!.duration)), shuffle: saved.shuffle === true, repeat: ['one', 'all'].includes(saved.repeat) ? saved.repeat : 'off' };
      sequence = Math.max(0, ...state.queue.map(item => Number(item.id.split('-').at(-1)) || 0));
      const resume = JSON.parse(storage?.getItem(POSITION_STORAGE_KEY) ?? 'null');
      if (resume && resume.trackId === state.trackId && Number.isFinite(resume.position)) state = { ...state, position: Math.max(0, Math.min(resume.position, library.getTrack(state.trackId!)!.duration)) };
    }
  } catch { /* Empty state is valid. No demo queue is injected. */ }
  let active: AudioSlot = 'a', prepared = '', nextPrepared = '';
  let nextLoad: { id: string; log: Operation } | undefined;
  let nextPreparing: { id: string; slot: AudioSlot; promise: Promise<void> } | undefined;
  /** Cuts being edited; the track repeats until the editor is closed. */
  let draft: { trackId: string; cuts: Cuts } | undefined;
  const cutsOf = (id: string): Cuts => draft?.trackId === id ? draft.cuts : trims?.get(id) ?? [];
  const land = (id: string, position: number) => { const cuts = cutsOf(id); return cuts.length ? Math.min(landing(cuts, position), library.getTrack(id)?.duration ?? Infinity) : position; };
  const endOf = (track: import('../types').Track) => lastSecond(cutsOf(track.id), track.duration);
  /** Where a track begins when it is started from its beginning: at the first line if intros are skipped. */
  const opening = (id: string) => { const track = library.getTrack(id), at = !draft && intro?.(id) || 0; return land(id, track && at < endOf(track) - 10 ? at : 0); };
  /** The track plays from its beginning and nobody has sought in it: a text found a little later still skips the intro. */
  let fresh = false;
  const LATE = 10;
  const sendCuts = (id: string) => audio.cuts?.(id, engineCuts(cutsOf(id), library.getTrack(id)?.duration ?? Infinity));
  const repeating = () => state.repeat === 'one' || !!draft;
  const other = (slot: AudioSlot): AudioSlot => slot === 'a' ? 'b' : 'a';
  const waves = new Map<string, readonly number[]>(), listeners = new Set<(state: PlayerState) => void>();
  const waveSubscriptions = new Map<string, () => void>();
  let timer: ReturnType<typeof setInterval> | undefined, saveTimer: ReturnType<typeof setTimeout> | undefined, lastSaved = 0, lastTick = performance.now();
  let overlapEnd = 0, sleepEnd = 0;
  /** A jump to a transition lands this many seconds before it. */
  const CUE = .3;
  // Native hand-off (see AudioEngine.arm): the key of the plan the engine holds, and since when it is overdue.
  let armedKey = '', armOverdue = 0;
  /** Counts what each slot was given to load, and what it held when the engine was last told to go there. */
  const loads: Record<AudioSlot, number> = { a: 0, b: 0 };
  let sentTo: { slot: AudioSlot; trackId: string; load: number } | undefined;
  const loadSlot: AudioEngine['prepare'] = (slot, ...rest) => { loads[slot]++; return audio.prepare(slot, ...rest); };
  let savedQueue: unknown, savedKey = '';
  function persist() {
    const { crossfade: _crossfade, transition: _transition, notice: _notice, resolving: _resolving, sleepTimer: _sleepTimer, ...resume } = state;
    try {
      // The queue can hold thousands of entries. Rewrite it only when it changes;
      // the resume position goes to its own tiny key every few seconds (each save is a synced file write).
      const key = `${resume.trackId}|${resume.currentIndex}|${resume.shuffle}|${resume.repeat}`;
      if (savedQueue !== resume.queue || savedKey !== key) { storage?.setItem(PLAYER_STORAGE_KEY, JSON.stringify({ ...resume, playing: false, ...(originalOrder ? { order: originalOrder.map(item => item.id) } : {}) })); savedQueue = resume.queue; savedKey = key; }
      storage?.setItem(POSITION_STORAGE_KEY, JSON.stringify({ trackId: resume.trackId, position: resume.position }));
      lastSaved = Date.now();
    } catch { /* Playback remains usable if storage is denied. */ }
  }
  function publish(next: PlayerState) {
    const previous = state; state = next;
    if (previous.trackId !== state.trackId || previous.queue !== state.queue || previous.repeat !== state.repeat) updateWaveforms();
    if (state.playing && !state.resolving && state.trackId && (previous.trackId !== state.trackId || !previous.playing || previous.resolving)) library.recordPlay(state.trackId);
    const running = state.playing || !!state.sleepTimer;
    if (running && !timer) { lastTick = performance.now(); timer = setInterval(tick, tickEvery()); }
    if (!running && timer) { clearInterval(timer); timer = undefined; }
    if (!saveTimer && (!state.playing || Date.now() - lastSaved > 5000)) saveTimer = setTimeout(() => { saveTimer = undefined; persist(); }, 500);
    syncArm(); syncQueue();
    for (const listener of listeners) listener(state);
  }
  /*
   * The engine's own copy of the queue: Android can freeze this WebView in the background for
   * hours, and then the service continues alone (see AudioEngine.queue). Sent when it changes,
   * and every 15 s anyway (links resolved ahead of time become available meanwhile).
   */
  let queueKey = '', queueSentAt = 0, queueInputs: readonly unknown[] = [], queueRevision = 0;
  function syncQueue() {
    if (!audio.queue || disposed) return;
    // Called on every tick: build the plan only when something it is made of has changed.
    const inputs = [state.queue, state.currentIndex, state.trackId, state.repeat, !!state.sleepTimer, settings.getSnapshot(), processing?.getSnapshot(), fixed, queueRevision, trims?.getSnapshot(), draft];
    if (Date.now() - queueSentAt < 15_000 && inputs.every((value, index) => value === queueInputs[index])) return;
    queueInputs = inputs;
    // Also while paused: playback can be resumed from the lock screen with this WebView still frozen.
    const auto = !!state.trackId && !repeating() && !state.sleepTimer;
    const ids: string[] = [];
    if (state.trackId) { ids.push(state.trackId); for (let index = nextFrom(state.currentIndex); index !== null && ids.length < 25; index = nextFrom(index)) { ids.push(state.queue[index]!.trackId); if (index === state.currentIndex) break; } }
    const previous = state.currentIndex > 0 ? state.queue[state.currentIndex - 1]?.trackId : undefined;
    if (previous) ids.unshift(previous);
    const cursor = previous ? 1 : 0;
    const crossfade = Number(settings.getSnapshot().crossfade ?? 3);
    const items = ids.flatMap(id => { const track = library.getTrack(id); return track ? [{ track, processing: processing ? processingFor(id) : { speed: 1, speedPitch: 1, pitch: 0, volume: normalizationGain(id) }, cuts: engineCuts(cutsOf(id), track.duration) }] : []; });
    const key = JSON.stringify([auto, cursor, crossfade, items.map(item => [item.track.id, item.processing, item.cuts])]), now = Date.now();
    if (key === queueKey && now - queueSentAt < 15_000) return;
    queueKey = key; queueSentAt = now;
    audio.queue({ items, cursor, crossfade: Number.isFinite(crossfade) ? crossfade : 0, auto });
  }
  /** A beat-matched overlap that is still ahead (or has only just been reached). */
  function mixAhead(track: import('../types').Track, next: import('../types').Track, position: number) {
    if (!mixer || !audio.mix || repeating()) return null;
    const mix = mixer.plan(track.id, next.id); if (!mix || position > mix.at + .75) return null;
    if (processing) { const a = processing.get(track.id), b = processing.get(next.id); if (processingRate(a) !== processingRate(b) || processingPitch(a) !== processingPitch(b)) return null; }
    return mix;
  }
  let cued = '';
  function transitionPlan(track: import('../types').Track, next: import('../types').Track, rate: number, position: number) {
    const mix = mixAhead(track, next, position), plain = mix ? null : crossfadePlan(track, next, rate); if (!mix) return plain && { ...plain, mix: undefined };
    // The next track waits at the bar it comes in from, so it starts without loading.
    const key = `${other(active)}|${next.id}|${mix.from}`;
    if (nextPrepared === next.id && cued !== key) { cued = key; audio.seek(other(active), mix.from); }
    return { fromStart: mix.at, fromEnd: mix.at + mix.seconds, toStart: mix.from + Math.max(0, position - mix.at) / mix.ratio, duration: mix.seconds, fadeOut: mix.seconds, fadeIn: mix.seconds, mix };
  }
  function crossfadePlan(track: import('../types').Track, next: import('../types').Track, rate: number) {
    if (repeating()) return null;
    // A trimmed ending or beginning is planned as if the file really ended or began there.
    const seconds = Number(settings.getSnapshot().crossfade ?? 3) * rate, end = endOf(track), start = Math.max(firstSecond(cutsOf(next.id)), land(next.id, Math.max(0, opening(next.id) - seconds))), part = (id: string, from: number, to: number, duration: number) => wavePart(waves.get(id) ?? NO_WAVE, from, to, duration);
    const plan = planCrossfade({ from: end < track.duration ? { ...track, duration: end } : track, to: start ? { ...next, duration: Math.max(0, next.duration - start) } : next, fromWave: part(track.id, 0, end, track.duration), toWave: part(next.id, start, next.duration, next.duration), seconds, repeat: state.repeat, sameAlbumGapless: settings.getSnapshot().sameAlbumGapless !== false });
    return plan && start ? { ...plan, toStart: plan.toStart + start } : plan;
  }
  /** What the engine should do by itself at the end of this track; null when JavaScript decides. */
  function handOffPlan() {
    if (!audio.arm || !state.playing || state.resolving || state.crossfade || !state.trackId || prepared !== state.trackId || repeating() || state.sleepTimer) return null;
    const index = nextIndex(), next = index === null ? undefined : library.getTrack(state.queue[index]!.trackId);
    if (!next || nextPrepared !== next.id) return null;
    const track = library.getTrack(state.trackId); if (!track) return null;
    const rate = audio.clock?.(active)?.rate ?? 1, plan = crossfadePlan(track, next, rate);
    return { track: next, at: plan ? plan.fromStart : -1, until: plan ? plan.fromEnd : track.duration + 3600, duration: plan ? plan.duration : 0, fadeOut: plan ? plan.fadeOut : 0, fadeIn: plan ? plan.fadeIn : 0, position: plan ? plan.toStart : intro?.(next.id) ? opening(next.id) : 0 };
  }
  function syncArm() {
    if (!audio.arm || disposed) return;
    const plan = handOffPlan();
    const key = plan ? [active, plan.track.id, plan.at.toFixed(2), plan.until.toFixed(2), plan.duration.toFixed(2), plan.fadeOut.toFixed(2), plan.fadeIn.toFixed(2), plan.position.toFixed(2)].join('|') : '';
    if (key === armedKey) return;
    if (!plan && !armedKey) return;
    armedKey = key; armOverdue = 0;
    if (plan) sentTo = { slot: other(active), trackId: plan.track.id, load: loads[other(active)] };
    audio.arm(active, other(active), plan);
  }
  /** The engine switched to the armed next track on its own (screen off, notification "next"). */
  function nativeAdvance(event: import('../audio/audio-engine').AudioEvent) {
    armedKey = ''; armOverdue = 0;
    const latency = event.at ? Math.max(0, Date.now() - event.at) : 0, hidden = typeof document !== 'undefined' && document.hidden;
    let index = nextIndex();
    if (index === null || state.queue[index]?.trackId !== event.trackId) {
      // Queue changed meanwhile: follow what is actually playing.
      const found = state.queue.findIndex((item, at) => at > state.currentIndex && item.trackId === event.trackId);
      diagnostics?.record('player', 'handoff.mismatch', { expected: index === null ? null : state.queue[index]?.trackId, playing: event.trackId, found }, 'warn');
      if (found < 0) { requestResync(); return; } index = found;
    }
    if (event.slot !== active) { diagnostics?.record('player', 'handoff.slot', { slot: event.slot, active }, 'warn'); requestResync(); return; }
    const from = state.trackId!, to = state.queue[index]!.trackId, seconds = event.seconds ?? 0, position = land(to, event.position ?? 0);
    diagnostics?.record('player', 'handoff.received', { trackId: to, kind: event.manual ? 'manual' : seconds > 0 ? 'crossfade' : 'end', latencyMs: latency, hidden });
    // The queue was edited while the report was on its way, and the slot that plays was given another track to load.
    if (sentTo?.slot === event.to && sentTo?.trackId === to && loads[sentTo.slot] !== sentTo.load) {
      diagnostics?.record('player', 'handoff.overwritten', { trackId: to }, 'warn');
      void change(index, state.playing, false, 1, position + latency / 1000, true, 'handoff'); return;
    }
    active = other(active); prepared = to; nextPrepared = ''; nextPreparing = undefined; buffering++; fresh = true; syncLoop();
    const track = library.getTrack(to); if (track) audio.select?.(active, track);
    skipped = 0; fix(to, true); if (processing) audio.processing?.(active, processingFor(to), to);
    // The crossfade itself runs in the engine; the state carries only the transition for the
    // animations. The next track is prepared right away (the engine waits for the fade to end),
    // so nothing here depends on a WebView timer that Android may throttle in the background.
    overlapEnd = 0;
    const transition = hidden ? undefined : event.manual ? { id: ++transitionId, kind: 'manual' as const, from, to, duration: 240, direction: 1 as const } : seconds > 0 ? { id: ++transitionId, kind: 'crossfade' as const, from, to, duration: Math.max(0, seconds * 1000 - latency), direction: 1 as const } : undefined;
    publish({ ...state, currentIndex: index, trackId: to, position, crossfade: undefined, transition });
    void prepareNext();
  }
  // Nobody sees the clock while the app is hidden: tick once a second instead of 12 times
  // (transitions are switched by the engine; see AudioEngine.arm).
  const hidden = () => typeof document !== 'undefined' && document.hidden;
  const tickEvery = () => hidden() ? 1000 : 80;
  // Android throttles WebView timers in the background (down to one wake-up a minute): short waits are skipped there.
  const later = (run: () => void, ms: number) => { if (hidden() && ms <= 1000) queueMicrotask(run); else setTimeout(run, ms); };
  const onVisibility = () => { if (!hidden()) requestResync(); if (!timer) return; clearInterval(timer); timer = setInterval(tick, tickEvery()); if (!hidden()) tick(); };
  if (typeof document !== 'undefined') document.addEventListener('visibilitychange', onVisibility);
  /*
   * Queue entries found unplayable while the previous track was still playing (removed, region
   * block, preview only…): the queue walks past them silently, so the engine arms a smooth
   * transition straight to the one after.
   */
  const unplayable = new Set<string>();
  const nextFrom = (from: number): number | null => {
    const length = state.queue.length;
    for (let step = 1; step <= length; step++) {
      let index = from + step;
      if (index >= length) { if (state.repeat !== 'all' || length < 2) return null; index -= length; }
      if (index === from) return null;
      if (!unplayable.has(state.queue[index]!.id)) return index;
    }
    return null;
  };
  const nextIndex = () => nextFrom(state.currentIndex);
  function updateWaveforms() {
    const index = nextIndex();
    const targets = settings.getSnapshot().waveform === false ? [] : [...new Set([state.trackId, index === null ? undefined : state.queue[index]?.trackId].filter((id): id is string => !!id))];
    library.setWaveformTargets?.(targets);
    // Without the waveform view, loudness is still measured for normalization.
    if (!targets.length && settings.getSnapshot().normalize !== false) for (const id of [state.trackId, index === null ? undefined : state.queue[index]?.trackId]) if (id && !loudness.has(id)) void library.getLoudness?.(id).then(level => { if (Number.isFinite(level)) learnLoudness(id, level!); }).catch(() => {});
    for (const [id, unsubscribe] of waveSubscriptions) if (!targets.includes(id)) { unsubscribe(); waveSubscriptions.delete(id); }
    for (const id of waves.keys()) if (!targets.includes(id)) waves.delete(id);
    for (const id of targets) {
      const accept = (value: import('../types').Waveform | null) => {
        if (!disposed && waveSubscriptions.has(id) && value?.status !== 'building' && value?.status !== 'deferred') waves.set(id, value?.compressed ? waveLevels(value.samples) : value?.samples ?? []);
        if (!disposed && Number.isFinite(value?.loudness)) learnLoudness(id, value!.loudness!);
        else if (!disposed && value?.status !== 'building' && value?.status !== 'deferred' && settings.getSnapshot().normalize !== false && !loudness.has(id)) void library.getLoudness?.(id).then(level => { if (Number.isFinite(level)) learnLoudness(id, level!); }).catch(() => {});
      };
      if (!waveSubscriptions.has(id)) {
        waveSubscriptions.set(id, library.subscribeWaveform?.(id, accept) ?? (() => {}));
        void library.getWaveform(id).then(accept).catch(() => {});
      }
    }
  }
  async function prepareNext() {
    // change() still owns both slots until the outgoing fade stops. It preloads the
    // latest queue once the switch finishes, including edits and seeks made meanwhile.
    if (disposed || state.resolving) return;
    const index = nextIndex(), nextId = index === null ? undefined : state.queue[index]?.trackId, entryId = index === null ? '' : state.queue[index]!.id;
    // Waveform analysis never delays preparation of the next audio file.
    updateWaveforms();
    if (!nextId || state.crossfade || nextPrepared === nextId || nextPreparing?.id === nextId && nextPreparing.slot === other(active)) return;
    const token = ++buffering;
    const track = library.getTrack(nextId); if (!track) return;
    sendCuts(nextId);
    if (processing) audio.processing?.(other(active), processingFor(track.id), track.id);
    const load = diagnostics && startLoad(diagnostics, track, 'preload'); nextLoad = load && { id: nextId, log: load };
    // The slot no longer holds the track that was next before.
    nextPrepared = '';
    const pending = nextPreparing = { id: nextId, slot: other(active), promise: loadSlot(other(active), track, 'preload', load) };
    try { await pending.promise; load?.record('ready', { source: load.source, ms: load.ms() }); if (token === buffering && !disposed) { nextPrepared = nextId; preloadFailed = 0; syncArm(); } }
    catch (error) {
      const failed = token === buffering && !disposed;
      if (load) { if ((failed || state.trackId === nextId) && !aborted(error)) { streamFailed(load, error); gaveUp(load, error, 'warn'); } else load.record('cancelled', { ms: load.ms() }); }
      if (failed) notePreloadFailure(nextId, playbackFailureReason(error), entryId);
    }
    finally { if (nextPreparing === pending) nextPreparing = undefined; }
  }
  // A failed preload (network blip, expired link) is tried again a few times while that track is still next.
  // preloadFailed: when to try again (0 = nothing to retry).
  let preloadFailed = 0, preloadFailures = { id: '', count: 0 };
  function notePreloadFailure(id: string, reason: string = 'network', entryId = '') {
    preloadFailures = preloadFailures.id === id ? { id, count: preloadFailures.count + 1 } : { id, count: 1 };
    // Gone for good (or failing again with a fresh link): skip it now and check the one after.
    const permanent = ['region', 'protected', 'preview', 'unavailable', 'unsupported', 'file'].includes(reason) || ['auth', 'decoder'].includes(reason) && preloadFailures.count >= 2;
    if (permanent && entryId && state.queue.some(item => item.id === entryId)) {
      unplayable.add(entryId); queueRevision++; preloadFailed = 0;
      diagnostics?.record('player', 'skip.preload', { trackId: id, reason }, 'warn');
      queueMicrotask(() => { if (!disposed) void prepareNext(); });
      return;
    }
    // Network trouble is retried while the track is next, with growing pauses.
    preloadFailed = preloadFailures.count < 8 ? performance.now() + Math.min(30_000, 4000 * preloadFailures.count) : 0;
  }
  // Loudness normalization: bring every track to about -14 dBFS RMS (cut up to 9 dB, boost up to 6 dB).
  const loudness = new Map<string, number>(), TARGET = -14;
  function normalizationGain(id: string): number {
    if (settings.getSnapshot().normalize === false) return 1;
    const level = loudness.get(id); if (level === undefined) return 1;
    return 10 ** (Math.max(-9, Math.min(6, TARGET - level)) / 20);
  }
  // The gain of a track is fixed when it starts. A level measured while the track already plays
  // is used from its next start: the volume never changes in the middle of a track.
  let fixed: { id: string; gain: number; started: boolean } | undefined;
  function fix(id: string, started = false) { fixed = { id, gain: normalizationGain(id), started }; }
  function processingFor(id: string) { const value = processing!.get(id); const gain = fixed?.id === id ? fixed.gain : normalizationGain(id); return gain === 1 ? value : { ...value, volume: value.volume * gain }; }
  function learnLoudness(id: string, level: number) {
    if (loudness.get(id) === level) return; loudness.set(id, level); queueRevision++; if (loudness.size > 200) loudness.delete(loudness.keys().next().value!);
    if (!processing) return;
    if (state.trackId === id) {
      if (fixed?.id === id) { if (fixed.started) return; fixed = { ...fixed, gain: normalizationGain(id) }; }
      audio.processing?.(active, processingFor(id), id);
    }
    else if (nextPrepared === id || nextPreparing?.id === id) audio.processing?.(other(active), processingFor(id), id);
  }
  function syncLoop() { audio.loop?.(active, repeating()); audio.loop?.(other(active), false); }
  // Up to three silent retries per track in five minutes; returns the pause before the retry (0 = give up).
  const retries = new Map<string, { since: number; count: number }>();
  // A dropped connection gets more patience (about two minutes) than a broken link.
  function retry(id: string, reason: string): number {
    if (!['auth', 'network', 'timeout', 'decoder', 'unavailable'].includes(reason)) return 0;
    let entry = retries.get(id); if (!entry || Date.now() - entry.since > 300_000) entry = { since: Date.now(), count: 0 };
    const delays = ['network', 'timeout'].includes(reason) ? [700, 2000, 5000, 10_000, 20_000, 30_000, 45_000] : [700, 3000, 8000];
    if (entry.count >= delays.length) return 0;
    entry.count++; retries.delete(id); retries.set(id, entry); if (retries.size > 50) retries.delete(retries.keys().next().value!);
    return delays[entry.count - 1]!;
  }
  /** Wait the pause, but go at once when the connection comes back. */
  function retryLater(run: () => void, ms: number) {
    if (typeof window === 'undefined' || typeof navigator === 'undefined' || navigator.onLine !== false) { later(run, ms); return; }
    let done = false; const go = () => { if (done) return; done = true; window.removeEventListener('online', go); run(); };
    window.addEventListener('online', go); setTimeout(go, Math.max(ms, 60_000));
  }
  let skipped = 0;
  /** Where a stream broke off, until it is loaded again. */
  let lost: { position: number } | undefined;
  function cancelOverlap() { if (state.crossfade) audio.stop(other(active)); state = { ...state, crossfade: undefined }; overlapEnd = 0; }
  const aborted = (error: unknown) => error instanceof DOMException && error.name === 'AbortError';
  async function change(index: number, playing = state.playing, manual = true, direction: 1 | -1 = 1, position = 0, automatic = false, cause = 'play', earlier?: Operation) {
    const token = ++generation, item = state.queue[index], from = state.trackId;
    if (draft && item?.trackId !== draft.trackId) { const { trackId } = draft; draft = undefined; sendCuts(trackId); }
    fresh = position === 0; lost = undefined;
    if (item) { position = position ? land(item.trackId, position) : opening(item.trackId); sendCuts(item.trackId); }
    const reuseNext = !!item && nextPrepared === item.trackId && !state.crossfade;
    const pendingNext = item && nextPreparing?.id === item.trackId && nextPreparing.slot === other(active) && !state.crossfade ? nextPreparing.promise : undefined;
    buffering++; nextPrepared = ''; nextPreparing = undefined; cancelOverlap();
    const old = active; active = other(active); if (!reuseNext && !pendingNext) audio.stop(active);
    if (manual && state.playing && from) audio.fadeOut(old, .3); else audio.stop(old);
    prepared = '';
    publish({ ...state, currentIndex: item ? index : -1, trackId: item?.trackId ?? null, position, playing: !!item && playing, resolving: !!item,
      transition: manual && item && from && item.trackId !== from ? { id: ++transitionId, kind: 'manual', from, to: item.trackId, duration: 240, direction } : undefined });
    if (!item) { audio.stop(old); return; }
    const track = library.getTrack(item.trackId)!, ahead = nextLoad?.id === track.id && (reuseNext || pendingNext) ? nextLoad.log : undefined;
    const load = earlier ?? (diagnostics && startLoad(diagnostics, track, cause));
    if (load) load.source = undefined;
    if (reuseNext || pendingNext) audio.select?.(active, track);
    fix(track.id);
    if (processing) audio.processing?.(active, processingFor(track.id), track.id);
    try {
      const minimumFade = manual && playing && from ? new Promise<void>(resolve => later(resolve, 300)) : Promise.resolve();
      const selected = active;
      await Promise.all([reuseNext ? Promise.resolve() : pendingNext ? pendingNext.catch(error => { if (token !== generation || disposed) throw error; return loadSlot(selected, track, 'play', load); }) : loadSlot(active, track, 'play', load), minimumFade]);
      if (token !== generation || disposed) { load?.record('cancelled', { ms: load.ms() }); return; }
      audio.stop(old); prepared = track.id; syncLoop(); skipped = 0; if (unplayable.delete(item.id)) queueRevision++;
      if (state.playing) { if (fixed) fixed.started = true; audio.gain(active, 1); audio.start(active, state.position); }
      load?.record('ready', { source: load.source ?? ahead?.source ?? null, ms: load.ms(), ...(ahead && !load.source ? { ahead: true } : {}) });
      publish({ ...state, resolving: false }); void prepareNext();
    } catch (error) {
      if (token !== generation || disposed || aborted(error)) { load?.record('cancelled', { ms: load.ms() }); return; }
      if (load) streamFailed(load, error);
      const reason = playbackFailureReason(error);
      // Stream links expire and networks blip: one silent retry with a freshly resolved link first.
      const wait = retry(track.id, reason);
      if (wait) {
        load?.record('retry', { reason, wait }); audio.stop(old); prepared = '';
        retryLater(() => {
          if (token !== generation || disposed) { load?.record('cancelled', { ms: load.ms() }); return; }
          load?.record('start', { track: track.id, title: track.title, reason: 'retry' });
          // The queue, the pause button and the slider worked while it waited.
          void change(state.currentIndex, state.playing, false, direction, state.position, automatic, 'retry', load);
        }, wait);
        return;
      }
      if (load) gaveUp(load, error);
      audio.stop(old);
      // The queue moved here by itself and this track cannot be played: go on to the next one (not when the network is down).
      const following = nextIndex();
      if (automatic && state.playing && following !== null && following !== state.currentIndex && skipped < 3 && !['network', 'timeout'].includes(reason)) { skipped++; unplayable.add(item.id); queueRevision++; diagnostics?.record('player', 'skip.unplayable', { trackId: track.id, reason }, 'warn'); state = { ...state, notice: { id: ++noticeId, key: `player.error.${reason}` } }; void change(following, true, false, 1, 0, true); return; }
      publish({ ...state, playing: false, resolving: false, notice: { id: ++noticeId, key: `player.error.${reason}` } });
    }
  }
  function advance(automatic = false) {
    if (!state.queue.length) return;
    if (automatic && repeating()) { cancelOverlap(); const position = opening(state.trackId!); audio.seek(active, position); audio.start(active, position); publish({ ...state, position }); return; }
    const index = nextIndex();
    if (index === null) { cancelOverlap(); audio.pause(active); publish({ ...state, playing: false, position: library.getTrack(state.trackId ?? '')?.duration ?? 0, crossfade: undefined }); }
    else void change(index, state.playing, !automatic, 1, 0, automatic);
  }
  function ended(track: import('../types').Track) {
    if (state.sleepTimer?.endOfTrack) { audio.pause(active); publish({ ...state, position: track.duration, playing: false, sleepTimer: undefined }); }
    else advance(true);
  }
  function beginOverlap(index: number, overlap: import('../audio/crossfade').Overlap, position: number, mix?: import('../dj/mix').Mix) {
    const seconds = overlap.duration, from = state.trackId!, to = state.queue[index]!.trackId, outgoing = active; active = other(active);
    fix(to, true); if (processing) audio.processing?.(active, processingFor(to), to);
    if (mix) { audio.mix!(outgoing, active, mix); diagnostics?.record('player', 'mix', { trackId: from, next: to, at: mix.at, start: mix.from, seconds: mix.seconds, ratio: mix.ratio, cost: mix.cost }); }
    else if (audio.crossfade) audio.crossfade(outgoing, active, seconds, position, overlap); else { audio.gain(active, 0); audio.start(active, position); }
    prepared = to; nextPrepared = ''; overlapEnd = performance.now() + seconds * 1000; fresh = !mix; syncLoop(); skipped = 0;
    publish({ ...state, currentIndex: index, trackId: to, position, crossfade: { from, to, ...(mix ? { beats: mix.seconds / mix.beat } : {}), progress: 0, duration: seconds, fromPosition: state.position, toPosition: position }, transition: { id: ++transitionId, kind: 'crossfade', from, to, duration: seconds * 1000, direction: 1 } });
  }
  function tick() {
    const now = performance.now(), elapsed = Math.max(0, (now - lastTick) / 1000); lastTick = now;
    if (state.sleepTimer && !state.sleepTimer.endOfTrack) {
      const remaining = Math.max(0, (sleepEnd - now) / 1000);
      if (!remaining) { audio.pause(active); audio.stop(other(active)); publish({ ...state, playing: false, sleepTimer: undefined, crossfade: undefined }); return; }
      state = { ...state, sleepTimer: { ...state.sleepTimer, remaining, gain: Math.min(1, remaining / 10) } };
      if (!state.crossfade) audio.gain(active, Math.min(1, remaining / 10));
    }
    if (!state.playing || state.resolving || !state.trackId) { if (state.sleepTimer) publish({ ...state }); return; }
    const track = library.getTrack(state.trackId)!;
    const clock = audio.clock?.(active), position = Math.min(track.duration, Math.max(0, clock?.position ?? state.position + elapsed));
    if (clock?.stale) { requestResync(); return; }
    if (clock?.buffering) { if (state.sleepTimer) publish({ ...state }); return; }
    if (state.crossfade) {
      const progress = Math.min(1, Math.max(0, 1 - (overlapEnd - now) / (state.crossfade.duration * 1000)));
      if (!audio.crossfade) { audio.gain(active, Math.sin(progress * Math.PI / 2)); audio.gain(other(active), Math.cos(progress * Math.PI / 2)); }
      if (progress >= 1) { audio.stop(other(active)); publish({ ...state, position, crossfade: undefined }); void prepareNext(); }
      else publish({ ...state, position, crossfade: { ...state.crossfade, progress, fromPosition: state.crossfade.fromPosition + elapsed, toPosition: position } });
      return;
    }
    // A repeated track is started over by the engine itself.
    if (state.repeat === 'one' && position < 2 && state.position > endOf(track) - 2) fresh = true;
    if (fresh) {
      const late = position - firstSecond(cutsOf(track.id)) > LATE;
      if (late || intro?.(track.id) !== undefined) { fresh = false; const start = opening(track.id); if (!late && start - position > 1) { api.seek(start); return; } }
    }
    const index = nextIndex(), next = index === null ? undefined : library.getTrack(state.queue[index]!.trackId);
    // The engine stops at a trimmed end by itself; the clock may run a little past it before that is reported.
    const end = endOf(track), finished = !!clock?.ended || position >= Math.min(track.duration, end < track.duration ? end + .3 : end);
    const rate = clock?.rate ?? 1;
    const plan = next ? transitionPlan(track, next, rate, position) : null;
    if (preloadFailed && now >= preloadFailed) { preloadFailed = 0; void prepareNext(); }
    if (armedKey) {
      // The engine switches by itself. JavaScript steps in only if it clearly did not.
      const late = finished || (plan ? position >= plan.fromEnd + .5 : false);
      if (!late) armOverdue = 0; else if (!armOverdue) armOverdue = now;
      if (!late || now - armOverdue < 2000) { publish({ ...state, position }); return; }
      diagnostics?.record('player', 'handoff.fallback', { trackId: track.id, position: Math.round(position * 1000) / 1000, ended: !!clock?.ended }, 'warn');
      armedKey = ''; armOverdue = 0; audio.arm?.(active, other(active), null);
    }
    if (plan && index !== null && nextPrepared === next?.id && position >= plan.fromStart && position < plan.fromEnd && !state.sleepTimer?.endOfTrack) { beginOverlap(index, remainingOverlap(plan, position, rate), plan.toStart, plan.mix); return; }
    if (finished) ended(track);
    else publish({ ...state, position, ...(state.sleepTimer?.endOfTrack ? { sleepTimer: { ...state.sleepTimer, remaining: Math.max(0, playedLength(cutsOf(track.id), track.duration) - shownTime(cutsOf(track.id), position)) } } : {}) });
  }
  /*
   * After a freeze: the engine went on by itself while this WebView slept, and the events it
   * sent meanwhile describe a past that is already handled. Read where it is now and follow it.
   */
  let resyncing = false, resyncAgain = false;
  function requestResync() { if (resyncing) { resyncAgain = true; return; } resyncing = true; void resync(); }
  async function resync() {
    try { do { resyncAgain = false; const snapshot = await audio.sync?.(); if (snapshot && !disposed) follow(snapshot); } while (resyncAgain && !disposed); }
    catch (error) { diagnostics?.record('player', 'resync.failed', errorDetails(error), 'warn'); }
    finally { resyncing = false; }
  }
  function follow(snapshot: import('../audio/audio-engine').EngineSnapshot) {
    const slot = snapshot.current, now = snapshot.slots[slot];
    if (!now?.trackId || !now.ready || state.resolving) return;
    if (slot === active && now.trackId === state.trackId && prepared === now.trackId) {
      publish({ ...state, position: now.position, playing: now.playing });
      return;
    }
    // Forward from the current entry first (the engine only moves forward), then anywhere.
    const length = state.queue.length; let index = now.trackId === state.trackId ? state.currentIndex : -1;
    for (let step = 1; step <= length && index < 0; step++) { const at = (state.currentIndex + step) % length; if (state.queue[at]?.trackId === now.trackId) index = at; }
    if (index < 0) {
      diagnostics?.record('player', 'resync.unknown', { trackId: now.trackId }, 'warn');
      // "Play" on the headset started a track that has left the queue: the one that is shown was meant.
      if (now.playing && state.trackId) void change(state.currentIndex, true, false, 1, state.position, false, 'resume');
      return;
    }
    diagnostics?.record('player', 'resync', { from: state.trackId, to: now.trackId, index, playing: now.playing });
    generation++; buffering++; armedKey = ''; armOverdue = 0; overlapEnd = 0;
    active = slot; prepared = now.trackId; nextPreparing = undefined; skipped = 0;
    const following = nextFrom(index), waiting = snapshot.slots[other(slot)];
    nextPrepared = following !== null && waiting.ready && !waiting.playing && waiting.trackId === state.queue[following]!.trackId ? waiting.trackId : '';
    syncLoop(); fix(now.trackId, true);
    publish({ ...state, currentIndex: index, trackId: now.trackId, position: now.position, playing: now.playing, resolving: false, crossfade: undefined, transition: undefined });
    if (!nextPrepared) void prepareNext();
  }
  const unsubscribe = audio.subscribe?.(event => {
    if (disposed) return;
    if (event.stale) { diagnostics?.record('player', 'event.stale', { type: event.type, trackId: event.trackId }); requestResync(); return; }
    diagnostics?.record('system-player', event.type, { trackId: state.trackId, slot: event.slot, code: event.code, reason: event.reason, message: event.message, index: state.currentIndex, queue: state.queue.length });
    if (event.type === 'error' && event.slot && event.slot !== active) {
      // The preloaded next track failed (expired link, network): forget it, so nothing switches to a dead slot.
      if (state.crossfade) return;
      const id = nextPrepared || nextPreparing?.id, index = nextIndex(), entryId = index !== null && state.queue[index]?.trackId === id ? state.queue[index]!.id : '';
      if (id) { nextPrepared = ''; nextPreparing = undefined; buffering++; audio.stop(other(active)); notePreloadFailure(id, event.reason ?? 'network', entryId); syncArm(); }
    }
    else if (event.type === 'error') {
      const id = state.trackId, reason = (event.reason ?? 'decoder') as import('../types').PlaybackFailureReason;
      if (!state.playing && !state.resolving) return;
      // A 403 from an expired CDN link is reported as "auth"; re-resolve and continue from the same place.
      const wait = id ? retry(id, reason) : 0;
      if (id && wait) { const token = ++generation, { position } = state; diagnostics?.record('player', 'stream.retry', { trackId: id, reason, position }); prepared = ''; lost = { position }; retryLater(() => { if (token === generation && !disposed && state.trackId === id) void change(state.currentIndex, state.playing, false, 1, lost?.position ?? position, false, 'retry'); }, wait === 700 ? 0 : wait); return; }
      audio.pause(active); publish({ ...state, playing: false, resolving: false, notice: { id: ++noticeId, key: `player.error.${reason}` } });
    }
    // The engine reached the end and had nothing armed: move on now, without waiting for a (throttled) timer.
    else if (event.type === 'ended') {
      if (event.slot !== active || !state.playing || state.resolving || state.crossfade || !state.trackId || prepared !== state.trackId || repeating()) return;
      if (armedKey) { armedKey = ''; armOverdue = 0; audio.arm?.(active, other(active), null); }
      const track = library.getTrack(state.trackId); if (track) ended(track);
    }
    else if (event.type === 'advanced') nativeAdvance(event);
    else if (event.type === 'next') api.next(); else if (event.type === 'previous') api.previous(!event.trackId);
    else if (event.type === 'shuffle') api.setShuffle(!state.shuffle);
    else if (event.type === 'repeat') api.cycleRepeat();
    else if (event.type === 'seek' && event.trackId) {
      if (event.trackId === state.trackId && typeof event.position === 'number' && (!event.at || Date.now() - event.at < 2000)) {
        fresh = false; cancelOverlap(); publish({ ...state, position: event.position, transition: undefined }); void prepareNext();
      } else requestResync();
    }
    else if (event.type === 'seek' && typeof event.position === 'number' && (!event.slot || event.slot === active)) api.seek(event.position);
    else if (event.type === 'like' && state.trackId && typeof event.liked === 'boolean') library.setLiked(state.trackId, event.liked);
    else if (event.type === 'pause' || event.type === 'play') {
      // The engine has already paused or resumed on its own (system controls, headset, audio focus). After the
      // WebView slept, echoing the toggle back could hit the wrong slot, so read what actually plays instead.
      // A restored track has not been loaded yet: the engine had nothing to start.
      if (event.type === 'play' && state.trackId && !state.playing && prepared !== state.trackId) api.toggle();
      else if (audio.sync && !state.resolving) requestResync();
      else if (event.type === 'pause' ? state.playing : !state.playing) api.toggle();
    }
  });
  const api: PlayerApi = {
    livePosition() {
      const running = state.playing && !state.resolving && !!state.trackId && prepared === state.trackId;
      const clock = running ? audio.clock?.(active) : undefined, duration = library.getTrack(state.trackId ?? '')?.duration ?? Infinity;
      return { position: Math.min(duration, clock && !clock.buffering ? clock.position : state.position), rate: clock?.rate ?? 1, playing: running && !!clock && !clock.buffering && !clock.ended };
    },
    adjacentTrackId(direction) {
      const index = direction === 1 ? nextIndex() : state.currentIndex - 1;
      return index === null ? undefined : state.queue[index]?.trackId;
    },
    getSnapshot: () => state, subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); },
    play(ids, index = 0) { const queue = ids.filter(id => library.getTrack(id)).map(entry); if (!queue.length) return; index -= ids.slice(0, index).filter(id => !library.getTrack(id)).length; originalOrder = null; unplayable.clear(); queueRevision++; state = { ...state, queue, shuffle: false }; void change(Math.max(0, Math.min(queue.length - 1, index)), true); },
    toggle() {
      if (!state.trackId) return;
      if (state.playing) { audio.pause(active); audio.pause(other(active)); publish({ ...state, playing: false }); }
      else if (prepared !== state.trackId) void change(state.currentIndex, true, false, 1, state.position, false, 'resume');
      else { const position = land(state.trackId, state.position >= endOf(library.getTrack(state.trackId)!) ? 0 : state.position); cancelOverlap(); if (fixed) fixed.started = true; audio.gain(active, 1); audio.start(active, position); publish({ ...state, playing: true, position }); }
    },
    resume() { if (!state.playing) this.toggle(); },
    next() {
      // "Rewind instead of skipping": with a transition ready, the current track jumps to it.
      const index = nextIndex(), track = library.getTrack(state.trackId ?? ''), following = index === null ? undefined : library.getTrack(state.queue[index]!.trackId);
      if (settings.getSnapshot().djSkip === true && state.playing && !state.resolving && !state.crossfade && track && following && nextPrepared === following.id) {
        const mix = mixAhead(track, following, state.position), start = mix && mix.at - CUE;
        if (start && start - state.position > 2) { this.seek(start); return; }
      }
      advance();
    },
    // Within the first 5 s: previous track; later: back to the start (also for the Android notification and headset).
    previous(restart = true) { if (!state.trackId) return; if (restart && shownTime(cutsOf(state.trackId), state.position) > 5) this.seek(0); else void change(Math.max(0, state.currentIndex - 1), state.playing, true, -1); },
    skipTo(id) { const index = state.queue.findIndex(item => item.id === id); if (index >= 0) void change(index, true); },
    seek(seconds) { if (!state.trackId || !Number.isFinite(seconds)) return; fresh = false; cancelOverlap(); const position = land(state.trackId, Math.max(0, Math.min(library.getTrack(state.trackId)!.duration, seconds))); if (prepared === state.trackId) audio.seek(active, position); else if (lost) lost.position = position; publish({ ...state, position, transition: undefined }); void prepareNext(); },
    setShuffle(shuffle) {
      if (shuffle === state.shuffle) return;
      let queue = [...state.queue];
      if (shuffle) { originalOrder = [...queue]; for (let i = queue.length - 1; i > state.currentIndex + 1; i--) { const j = state.currentIndex + 1 + Math.floor(Math.random() * (i - state.currentIndex)); [queue[i], queue[j]] = [queue[j]!, queue[i]!]; } }
      else if (originalOrder) { const played = queue.slice(0, state.currentIndex + 1), ids = new Set(played.map(item => item.id)), available = new Set(queue.map(item => item.id)); queue = [...played, ...originalOrder.filter(item => available.has(item.id) && !ids.has(item.id)), ...queue.filter(item => !originalOrder!.some(old => old.id === item.id) && !ids.has(item.id))]; originalOrder = null; }
      publish({ ...state, queue, shuffle }); void prepareNext();
    },
    cycleRepeat() { publish({ ...state, repeat: state.repeat === 'off' ? 'all' : state.repeat === 'all' ? 'one' : 'off' }); syncLoop(); void prepareNext(); },
    enqueue(trackId, next = false) { if (!library.getTrack(trackId)) return; const queue = [...state.queue], at = next ? state.currentIndex + 1 : queue.length; queue.splice(at, 0, next ? { ...entry(trackId), chosen: true } : entry(trackId)); publish({ ...state, queue, currentIndex: state.trackId ? state.currentIndex : at, trackId: state.trackId ?? trackId }); void prepareNext(); },
    move(id, to) { const queue = [...state.queue], from = queue.findIndex(item => item.id === id), activeId = queue[state.currentIndex]?.id; if (from < 0 || !Number.isFinite(to)) return; const [item] = queue.splice(from, 1); queue.splice(Math.max(0, Math.min(to, queue.length)), 0, { ...item!, chosen: true }); publish({ ...state, queue, currentIndex: queue.findIndex(item => item.id === activeId) }); void prepareNext(); },
    placeNext(id) { const from = state.queue.findIndex(item => item.id === id), to = state.currentIndex + 1; if (from <= to) return; const queue = [...state.queue], [item] = queue.splice(from, 1); queue.splice(to, 0, item!); publish({ ...state, queue }); void prepareNext(); },
    setUpcoming(entries) { publish({ ...state, queue: [...state.queue.slice(0, state.currentIndex + 1), ...entries.map(item => 'id' in item ? item : { ...item, ...entry(item.trackId) })] }); void prepareNext(); },
    remove(id) { const activeId = state.queue[state.currentIndex]?.id, queue = state.queue.filter(item => item.id !== id); if (activeId === id) { state = { ...state, queue }; void change(Math.min(state.currentIndex, queue.length - 1), state.playing, false); } else { publish({ ...state, queue, currentIndex: queue.findIndex(item => item.id === activeId) }); void prepareNext(); } },
    clearUpcoming() { publish({ ...state, queue: state.queue.slice(0, state.currentIndex + 1) }); void prepareNext(); },
    setSleepTimer(minutes) { if (minutes === null) { sleepEnd = 0; publish({ ...state, sleepTimer: undefined }); audio.gain(active, 1); } else { const track = library.getTrack(state.trackId ?? ''), cuts = cutsOf(state.trackId ?? ''), remaining = minutes === 'track' ? playedLength(cuts, track?.duration ?? 0) - shownTime(cuts, state.position) : minutes * 60; sleepEnd = performance.now() + remaining * 1000; publish({ ...state, sleepTimer: { remaining, endOfTrack: minutes === 'track', gain: 1 } }); } },
    previewCuts(cuts) {
      const id = state.trackId; if (!id || !cuts && !draft) return;
      draft = cuts ? { trackId: id, cuts } : undefined; fresh = false; cancelOverlap(); applyCuts(id); void prepareNext();
    },
    dispose() { disposed = true; generation++; buffering++; clearInterval(timer); if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', onVisibility); clearTimeout(saveTimer); persist(); unsubscribe?.(); unsubscribeSettings(); unsubscribeProcessing?.(); unsubscribeTrims?.(); for (const unsubscribeWave of waveSubscriptions.values()) unsubscribeWave(); waveSubscriptions.clear(); library.setWaveformTargets?.([]); audio.dispose(); listeners.clear(); },
  };
  let normalizeSetting = settings.getSnapshot().normalize !== false;
  const unsubscribeSettings = settings.subscribe(() => {
    updateWaveforms();
    const next = settings.getSnapshot().normalize !== false;
    if (next !== normalizeSetting) { normalizeSetting = next; if (fixed) fixed = { ...fixed, gain: normalizationGain(fixed.id) }; if (processing && state.trackId) audio.processing?.(active, processingFor(state.trackId), state.trackId); }
  });
  /** The cuts of a loaded track have changed: the engine is told, and a position inside a cut moves on. */
  function applyCuts(id: string) {
    sendCuts(id); syncLoop();
    if (id !== state.trackId) return;
    const position = land(id, state.position);
    if (position !== state.position && position < endOf(library.getTrack(id)!)) api.seek(position); else publish({ ...state });
  }
  const unsubscribeTrims = trims?.subscribe(() => { for (const id of new Set([state.trackId, nextPrepared || nextPreparing?.id])) if (id) applyCuts(id); });
  const unsubscribeProcessing = processing?.subscribe(() => {
    if (state.trackId) audio.processing?.(active, processingFor(state.trackId), state.trackId);
    const id = state.crossfade?.from ?? (nextPrepared || nextPreparing?.id);
    if (id) audio.processing?.(other(active), processingFor(id), id);
  });
  updateWaveforms();
  if (state.trackId && audio.sync) {
    const startup = generation;
    void audio.sync().then(snapshot => { if (!disposed && startup === generation) follow(snapshot); }).catch(() => {});
  }
  return api;
}
