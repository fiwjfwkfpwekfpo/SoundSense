import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createPlayer } from '../../../../src/core/playback/player';
import { createAudioSettings } from '../../../../src/core/audio/audio-settings';
import type { AudioEngine, AudioEvent, AudioSlot, HandOffPlan } from '../../../../src/core/audio/audio-engine';
import type { LibraryApi, SettingsApi } from '../../../../src/core/api';
import type { Track } from '../../../../src/core/types';

/** The same numbers for the same seed, so that a failure can be repeated: SS_SEED=17 npm test -- player-random */
function numbers(seed: number) { return () => { seed = seed + 0x6D2B79F5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
const ids = ['a', 'b', 'c', 'd', 'e', 'f'], track = (id: string): Track => ({ id, title: id, artist: { id: 'x', name: 'x' }, duration: 30, artwork: {}, liked: false, sources: [{ kind: 'sc', externalId: id }] }) as unknown as Track;

type Kind = 'plain' | 'desktop' | 'phone';
/**
 * Two slots that load for a while, sometimes in vain, and play on by the clock. The desktop one overlaps
 * tracks itself; the phone one also changes tracks by itself, reports it late and is paused from outside.
 */
function engine(random: () => number, broken: Set<string>, kind: Kind) {
  type Slot = { track: string; ready: boolean; playing: boolean; from: number; at: number; token: number; loop: boolean };
  const empty = (): Slot => ({ track: '', ready: false, playing: false, from: 0, at: 0, token: 0, loop: false }), slots: Record<AudioSlot, Slot> = { a: empty(), b: empty() };
  const place = (slot: Slot) => { const position = slot.playing ? slot.from + (performance.now() - slot.at) / 1000 : slot.from; return slot.loop ? position % 30 : Math.min(30, position); };
  const hold = (slot: Slot, position = place(slot)) => { slot.from = position; slot.at = performance.now(); };
  const audio: AudioEngine = {
    async prepare(name, item) { const slot = slots[name]; slot.playing = slot.ready = false; slot.from = 0; slot.track = item.id; const token = ++slot.token; await new Promise(resolve => setTimeout(resolve, random() * 900)); if (token !== slot.token) throw new DOMException('Superseded', 'AbortError'); if (broken.has(item.id)) throw Object.assign(new Error('gone'), { status: 404 }); slot.ready = true; },
    start(name, position) { const slot = slots[name]; if (!slot.ready) throw new Error(`Slot ${name} is started before it is ready`); slot.playing = true; hold(slot, position); },
    pause(name) { hold(slots[name]); slots[name].playing = false; }, stop(name) { const { token } = slots[name]; slots[name] = { ...empty(), token: token + 1 }; },
    seek(name, position) { hold(slots[name], position); }, gain() {}, fadeOut() {}, loop(name, value) { hold(slots[name]); slots[name].loop = value; }, processing() {}, cuts() {},
    clock: name => ({ position: place(slots[name]), playing: slots[name].playing, ended: slots[name].playing && place(slots[name]) >= 30, buffering: false }), subscribe(value) { listener = value; return () => {}; }, dispose() { clearInterval(pulse); },
  };
  let listener: (event: AudioEvent) => void = () => {}, current: AudioSlot = 'a', armed: { from: AudioSlot; to: AudioSlot; plan: HandOffPlan } | null = null, fading: { from: AudioSlot; until: number } | null = null, told = -1;
  const emit = (event: AudioEvent) => { setTimeout(() => listener({ ...event, at: Date.now() }), random() * 150); }, silence = (name: AudioSlot) => { hold(slots[name]); slots[name].playing = false; };
  const overlap = (from: AudioSlot, to: AudioSlot, seconds: number, position: number) => { slots[to].playing = true; hold(slots[to], position); current = to; armed = null; if (seconds > 0) fading = { from, until: performance.now() + seconds * 1000 }; else silence(from); };
  const { start, pause, stop, prepare, seek } = audio;
  if (kind !== 'plain') audio.crossfade = (from, to, seconds, position) => { if (!slots[to].ready) throw new Error(`Slot ${to} is faded in before it is ready`); overlap(from, to, seconds, position); };
  audio.start = (name, position) => { if (fading) { silence(fading.from); fading = null; } current = name; told = -1; start(name, position); };
  audio.pause = name => { if (fading) { silence(fading.from); fading = null; } pause(name); };
  audio.stop = name => { if (fading) { silence(fading.from); fading = null; } if (armed && [armed.from, armed.to].includes(name)) armed = null; stop(name); };
  audio.seek = (name, position) => { told = -1; seek(name, position); };
  audio.select = name => { current = name; };
  audio.prepare = (name, ...rest) => { if (rest[1] !== 'preload') current = name; if (armed && [armed.from, armed.to].includes(name)) armed = null; return prepare(name, ...rest); };
  if (kind === 'phone') {
    audio.arm = (from, to, plan) => { armed = plan && { from, to, plan }; };
    audio.sync = async () => { const wait = random() * 60, look = (name: AudioSlot) => ({ trackId: slots[name].track, ready: slots[name].ready, playing: slots[name].playing, ended: place(slots[name]) >= 30, buffering: false, position: place(slots[name]) }); await new Promise(resolve => setTimeout(resolve, wait)); return { current, armed: armed?.plan.track.id ?? '', slots: { a: look('a'), b: look('b') } }; };
  }
  const pulse = setInterval(() => {
    if (fading && performance.now() >= fading.until) { silence(fading.from); fading = null; }
    const slot = slots[current], position = place(slot); if (kind !== 'phone' || !slot.playing || slot.loop) return;
    const over = position >= 30, able = armed && armed.from === current && slots[armed.to].ready && !slots[armed.to].playing && slots[armed.to].track === armed.plan.track.id && !fading;
    if (able && (over || armed!.plan.at >= 0 && position >= armed!.plan.at && position < armed!.plan.until)) {
      const { from, to, plan } = armed!, seconds = over ? 0 : Math.max(.05, Math.min(plan.duration, plan.until - position)); overlap(from, to, seconds, plan.position);
      emit({ type: 'advanced', slot: from, to, trackId: plan.track.id, position: plan.position, seconds });
    } else if (over && told !== slot.token) { told = slot.token; emit({ type: 'ended', slot: current }); }
  }, 50);
  /** The buttons of the headset: the engine obeys at once and tells afterwards. */
  const outside = () => { const slot = slots[current]; if (kind !== 'phone' || !slot.ready) return; if (slot.playing) { for (const name of ['a', 'b'] as const) audio.pause(name); emit({ type: 'pause', slot: current }); } else { audio.start(current, place(slot) >= 30 ? 0 : place(slot)); emit({ type: 'play', slot: current }); } };
  return { audio, slots, outside };
}
async function run(seed: number, kind: Kind) {
  const random = numbers(seed), pick = <T,>(list: readonly T[]) => list[Math.floor(random() * list.length)]!, broken = new Set(random() < .4 ? [pick(ids)] : []), done: string[] = [];
  const { audio, slots, outside } = engine(random, broken, kind), library = { getTrack: (id: string) => ids.includes(id) ? track(id) : undefined, recordPlay() {}, setLiked() {}, getWaveform: async () => null } as unknown as LibraryApi;
  const values = { crossfade: pick([0, 3, 12]), normalize: false, waveform: false }, player = createPlayer(library, { getSnapshot: () => values, subscribe: () => () => {} } as unknown as SettingsApi, audio, undefined, undefined, createAudioSettings());
  const shuffled = vi.spyOn(Math, 'random').mockImplementation(random), state = () => player.getSnapshot(), entry = () => pick(state().queue)?.id ?? '';
  const actions: Record<string, () => unknown> = {
    play: () => player.play(Array.from({ length: 1 + Math.floor(random() * 6) }, () => pick(ids)), Math.floor(random() * 6)), toggle: () => player.toggle(), next: () => player.next(), previous: () => player.previous(random() < .5), seek: () => player.seek(random() * 32),
    shuffle: () => player.setShuffle(!state().shuffle), repeat: () => player.cycleRepeat(), enqueue: () => player.enqueue(pick(ids), random() < .5), move: () => player.move(entry(), Math.floor(random() * 7)), remove: () => player.remove(entry()), clear: () => player.clearUpcoming(), skip: () => player.skipTo(entry()), ...(kind === 'phone' ? { outside } : {}),
  };
  const about = () => `${kind}, seed ${seed}: ${done.join(', ')} → ${JSON.stringify({ ...state(), queue: state().queue.map(item => `${item.id}:${item.trackId}`).join(' ') })} | ${JSON.stringify(slots)}`;
  const sound = () => {
    const { queue, currentIndex, trackId, position } = state();
    expect(queue[currentIndex]?.trackId ?? null, about()).toBe(trackId); expect(new Set(queue.map(item => item.id)).size, about()).toBe(queue.length); expect(position >= 0 && position <= 30, about()).toBe(true);
  };
  const stop = player.subscribe(sound);
  player.play(ids, 0);
  for (let step = 0; step < 60; step++) {
    const name = pick(Object.keys(actions)), before = state().queue.map(item => item.id).sort(); done.push(name); try { actions[name]!(); } catch (error) { throw new Error(`${String(error)}\n${about()}`); }
    const paused = kind !== 'phone' && !state().playing;
    if (['shuffle', 'move', 'seek', 'repeat', 'toggle', 'next'].includes(name)) expect(state().queue.map(item => item.id).sort(), about()).toEqual(before);
    await vi.advanceTimersByTimeAsync(random() < .3 ? random() * 25_000 : random() * 700); sound(); if (paused) expect(state().playing, about()).toBe(false);
    if (step % 6) continue;
    // Left alone for a while, what is heard is what is shown.
    done.push('…'); await vi.advanceTimersByTimeAsync(400); for (let wait = 0; wait < 300 && (state().resolving || state().crossfade || Object.values(slots).filter(slot => slot.playing).length > 1); wait++) await vi.advanceTimersByTimeAsync(100);
    const audible = () => Object.values(slots).filter(slot => slot.playing).map(slot => slot.track); let heard = audible();
    // The phone may have changed the track this very moment: its report takes a while.
    if (kind === 'phone' && heard.join() !== (state().playing ? state().trackId : '')) { await vi.advanceTimersByTimeAsync(300); heard = audible(); }
    expect(state().resolving, about()).toBe(false); expect(heard, about()).toEqual(state().playing ? [state().trackId] : []);
  }
  stop(); player.dispose(); shuffled.mockRestore();
}
beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });
const seeds = process.env.SS_SEED ? [Number(process.env.SS_SEED)] : Array.from({ length: Number(process.env.SS_RUNS ?? 15) }, (_, i) => i + 1).concat(116, 236, 933, 1347); // The last four once found a mistake each.
for (const kind of ['plain', 'desktop', 'phone'] as const) it(`plays what it shows after any sequence of actions (${kind})`, async () => { for (const seed of seeds) await run(seed, kind); }, 600_000);
