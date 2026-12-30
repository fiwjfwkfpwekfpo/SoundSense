import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createDj, type DjModels, type DjPort } from '../../../../src/core/dj/dj';
import type { TrackProfile } from '../../../../src/core/dj/mix';
import { createPlayer } from '../../../../src/core/playback/player';
import { createSettings } from '../../../../src/core/settings/settings';
import type { AudioEngine, AudioSlot } from '../../../../src/core/audio/audio-engine';
import type { LibraryApi } from '../../../../src/core/api';
import type { Track } from '../../../../src/core/types';

/** The same numbers for the same seed, so that a failure can be repeated: SS_SEED=17 npm test -- dj-random */
function numbers(seed: number) { return () => { seed = seed + 0x6D2B79F5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
const LENGTH = 120, tempos = [.5, .43, .37, .32], ids = Array.from({ length: 24 }, (_, i) => `t${i}`), tempo = (id: string) => tempos[Number(id.slice(1)) % 4]!;
const fill = (value: number, count: number) => Array.from({ length: count }, () => value);
const profile = (id: string): TrackProfile => { const beat = tempo(id), bars = Math.floor(50 / (beat * 4)); return { start: 0, end: LENGTH, beat, tonic: 0, minor: true, head: { first: 0, full: fill(1, 30), low: fill(.8, 30) }, tail: { first: LENGTH - 50, full: fill(1, bars), low: fill(.8, bars) } }; };

/** A listener who shuffles, skips and rearranges the queue while tracks are analysed slowly, and some of them never. */
async function evening(seed: number) {
  const random = numbers(seed), pick = <T,>(list: readonly T[]) => list[Math.floor(random() * list.length)]!, done: string[] = [], history: string[] = [], shuffled = vi.spyOn(Math, 'random').mockImplementation(random);
  const absent = new Set(ids.filter(() => random() < .15)), asked = new Map<string, number>(), mixed: [string, string][] = [];
  const tracks = new Map(ids.map(id => [id, { id, title: id, artist: { id, name: random() < .2 ? 'same' : id }, duration: LENGTH, artwork: {}, liked: false, sources: [] } as unknown as Track]));
  const library = { getTrack: (id: string) => tracks.get(id), recordPlay(id: string) { history.unshift(id); }, getSnapshot: () => ({ history }), getWaveform: async () => null } as unknown as LibraryApi;
  const settings = createSettings({ crossfade: 3, normalize: false, waveform: false, dj: true, djShuffle: true, djOrdered: true, djSkip: random() < .3, djMode: random() < .3 ? 'light' : 'full' });
  const ready: DjModels = { phase: 'ready', bytes: 1, total: 1 }, late = (ms: number) => new Promise(resolve => setTimeout(resolve, random() * ms));
  const port: DjPort = { state: async () => ready, download: async () => true, cancel: async () => {}, remove: async () => {}, onChange: () => () => {}, known: async wanted => { await late(200); return Object.fromEntries(wanted.filter(id => Number(id.slice(1)) % 3 === 0 && !absent.has(id)).map(id => [id, profile(id)])); },
    async profile(id, side) { asked.set(id, (asked.get(id) ?? 0) + 1); await late(1500); if (absent.has(id)) return null; const value = profile(id); if (side) value[side] = { ...value[side], vocal: value[side].full.map(() => 0) }; return value; } };
  const started: Partial<Record<AudioSlot, { at: number; position: number }>> = {}, start = (slot: AudioSlot, position: number) => { started[slot] = { at: performance.now(), position }; };
  const audio: AudioEngine = {
    async prepare() { await late(500); }, start, pause(slot) { delete started[slot]; }, stop(slot) { delete started[slot]; }, seek(slot, position) { if (started[slot]) start(slot, position); }, gain() {}, fadeOut() {}, dispose() {},
    clock: slot => { const from = started[slot], position = from ? Math.min(LENGTH, from.position + (performance.now() - from.at) / 1000) : 0; return { position, playing: !!from && position < LENGTH, ended: position >= LENGTH, buffering: false }; },
    crossfade(_from, to, _seconds, position) { start(to, position); }, mix(_from, to, mix) { start(to, mix.from); },
  };
  const dj = createDj({ port, library, settings }), player = createPlayer(library, settings, audio, undefined, undefined, undefined, dj); dj.attach(player);
  const state = () => player.getSnapshot(), next = () => state().queue[state().currentIndex + 1], entry = () => pick(state().queue).id, about = () => `seed ${seed}: ${done.join(', ')} → ${state().currentIndex} of ${state().queue.map(item => item.trackId)}`;
  player.subscribe(({ crossfade }) => { if (crossfade?.beats && mixed.at(-1)?.join() !== `${crossfade.from},${crossfade.to}`) mixed.push([crossfade.from, crossfade.to]); });
  const actions: Record<string, () => void> = { next: () => player.next(), ending: () => player.seek(LENGTH - 45), seek: () => player.seek(random() * LENGTH), enqueue: () => player.enqueue(pick(ids), true), move: () => player.move(entry(), state().currentIndex + 1), remove: () => { const id = entry(); if (id !== state().queue[state().currentIndex]?.id) player.remove(id); }, shuffle: () => player.setShuffle(!state().shuffle), toggle: () => player.toggle() };
  player.play(ids); player.setShuffle(true);
  for (let step = 0; step < 40; step++) {
    const name = random() < .4 ? 'next' : pick(Object.keys(actions)); done.push(name); actions[name]!();
    const entries = state().queue.map(item => item.id).sort(), played = state().queue.slice(0, state().currentIndex + 1).map(item => item.id), chosen = next()?.chosen ? next()!.id : '', at = state().currentIndex;
    await vi.advanceTimersByTimeAsync(random() * (random() < .3 ? 60_000 : 4000));
    // Nothing is lost or doubled, what was heard stays where it was, and what the listener put next stays next.
    expect(state().queue.map(item => item.id).sort(), about()).toEqual(entries); expect(state().queue.slice(0, played.length).map(item => item.id), about()).toEqual(played);
    if (chosen) expect(state().queue[at + 1]!.id, about()).toBe(chosen);
  }
  for (const [from, to] of mixed) expect(tempo(from), `${about()}: ${from} into ${to}`).toBe(tempo(to));
  for (const [id, times] of asked) expect(times, `${about()}: ${id} was analysed again and again`).toBeLessThan(absent.has(id) ? 200 : 12);
  player.dispose(); dj.dispose(); shuffled.mockRestore(); return { mixed: mixed.length, asked: Math.max(0, ...asked.values()) };
}
beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });
const seeds = process.env.SS_SEED ? [Number(process.env.SS_SEED)] : Array.from({ length: Number(process.env.SS_RUNS ?? 15) }, (_, i) => i + 1).concat(22); // The last one once found a mistake.
it('the DJ mode keeps the queue whole and mixes only tracks that match', async () => {
  let mixed = 0; for (const seed of seeds) { const result = await evening(seed); mixed += result.mixed; if (process.env.SS_SHOW) console.log(JSON.stringify(result)); }
  if (seeds.length > 1) expect(mixed).toBeGreaterThan(0);
}, 20_000 + seeds.length * 500);
