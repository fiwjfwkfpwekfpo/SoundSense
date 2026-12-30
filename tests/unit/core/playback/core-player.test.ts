import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createPlayer } from '../../../../src/core/playback/player';
import { createAudioSettings } from '../../../../src/core/audio/audio-settings';
import type { AudioEngine, AudioEvent, AudioSlot } from '../../../../src/core/audio/audio-engine';
import type { LibraryApi, SettingsApi } from '../../../../src/core/api';
import type { Track } from '../../../../src/core/types';
import { createTrims } from '../../../../src/core/library/trims';

const track = (id: string): Track => ({ id, title: id, artist: { id: 'x', name: 'x' }, duration: 100, artwork: {}, liked: false, sources: [{ kind: 'sc', externalId: id }] }) as unknown as Track;
function setup(options: { fail?: Set<string>; sync?: boolean; crossfade?: number; intro?: (id: string) => number | undefined; storage?: Pick<Storage, 'getItem' | 'setItem'> } = {}) {
  const tracks = new Map(['a', 'b', 'c', 'd'].map(id => [id, track(id)])), levels = new Map<string, (level: number) => void>();
  const library = { getTrack: (id: string) => tracks.get(id), recordPlay() {}, setLiked() {}, getWaveform: async () => null, getLoudness: (id: string) => new Promise<number>(resolve => levels.set(id, resolve)) } as unknown as LibraryApi;
  const settings = { getSnapshot: () => ({ crossfade: options.crossfade ?? 0, normalize: true, waveform: false }), subscribe: () => () => {} } as unknown as SettingsApi;
  const calls: string[] = [], volume: Record<AudioSlot, number> = { a: 1, b: 1 }, clocks: Record<AudioSlot, { position: number; playing: boolean; ended: boolean; buffering: boolean }> = { a: { position: 0, playing: false, ended: false, buffering: false }, b: { position: 0, playing: false, ended: false, buffering: false } };
  let emit: (event: AudioEvent) => void = () => {};
  const sent = new Map<string, unknown>(), loops: Record<AudioSlot, boolean> = { a: false, b: false }, trims = createTrims(library);
  const loaded: Record<AudioSlot, string> = { a: '', b: '' };
  const audio: AudioEngine = {
    async prepare(slot, item) { calls.push(`prepare:${slot}:${item.id}`); loaded[slot] = item.id; if (options.fail?.has(item.id)) throw Object.assign(new Error('gone'), { status: 404 }); },
    start(slot, position) { calls.push(`start:${slot}`); clocks[slot] = { position, playing: true, ended: false, buffering: false }; }, pause(slot) { clocks[slot].playing = false; }, stop(slot) { calls.push(`stop:${slot}`); clocks[slot] = { position: 0, playing: false, ended: false, buffering: false }; },
    seek(slot, position) { clocks[slot].position = position; }, gain() {}, fadeOut() {}, processing(slot, values) { volume[slot] = values.volume; calls.push(`volume:${slot}:${values.volume.toFixed(2)}`); },
    cuts(id, cuts) { sent.set(id, cuts); }, loop(slot, enabled) { loops[slot] = enabled; },
    clock: slot => clocks[slot], subscribe(listener) { emit = listener; return () => {}; }, dispose() {},
  };
  if (options.sync) audio.sync = async () => {
    const slot = (['a', 'b'] as const).find(id => clocks[id].playing) ?? (calls.filter(call => call.startsWith('start:')).at(-1)?.slice(6) as AudioSlot);
    return { current: slot, armed: '', slots: { a: { trackId: loaded.a, ready: !!loaded.a, ...clocks.a }, b: { trackId: loaded.b, ready: !!loaded.b, ...clocks.b } } };
  };
  const player = createPlayer(library, settings, audio, options.storage, undefined, createAudioSettings(), undefined, trims, options.intro);
  return { player, trims, sent, loops, calls, volume, clocks, levels, emit: (event: AudioEvent) => emit(event) };
}
const flush = async () => { for (let i = 0; i < 20; i++) await Promise.resolve(); };
describe('core player', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });
  it('starts the chosen track when others before it are missing', async () => {
    const { player } = setup(); player.play(['gone', 'a', 'b', 'c'], 2); await flush(); expect(player.getSnapshot().trackId).toBe('b'); player.dispose();
  });
  it('"next" at the end of the queue stops the track that is fading out as well', async () => {
    const { player, clocks } = setup({ crossfade: 3 }); player.play(['a', 'b']); await flush(); const slot = clocks.a.playing ? 'a' : 'b';
    clocks[slot].position = 98; await vi.advanceTimersByTimeAsync(100); expect(player.getSnapshot().crossfade).toBeTruthy();
    player.next(); expect(player.getSnapshot().playing).toBe(false); expect([clocks.a.playing, clocks.b.playing]).toEqual([false, false]); player.dispose();
  });
  it('a track that is loaded again follows what was done meanwhile', async () => {
    const fail = new Set(['c']), { player, clocks } = setup({ fail }); player.play(['a', 'b', 'c', 'd'], 2); await flush(); expect(player.getSnapshot().resolving).toBe(true);
    player.remove(player.getSnapshot().queue[0]!.id); player.toggle(); player.seek(40); fail.clear(); await vi.advanceTimersByTimeAsync(5000);
    expect(player.getSnapshot()).toMatchObject({ currentIndex: 1, trackId: 'c', playing: false, position: 40, resolving: false }); expect([clocks.a.playing, clocks.b.playing]).toEqual([false, false]); player.dispose();
  });
  it('"play" on the headset starts a restored track that has not been loaded yet', async () => {
    const values = new Map<string, string>(), storage = { getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => void values.set(key, value) };
    const first = setup({ storage }).player; first.play(['a', 'b'], 1); await flush(); first.dispose();
    const { player, clocks, emit } = setup({ storage, sync: true }); emit({ type: 'play', slot: 'a' }); await vi.advanceTimersByTimeAsync(500);
    expect(player.getSnapshot()).toMatchObject({ trackId: 'b', playing: true, resolving: false }); expect(clocks.a.playing || clocks.b.playing).toBe(true); player.dispose();
  });
  it('a stream that broke off stays paused and goes on from the new place', async () => {
    const { player, clocks, emit } = setup(); player.play(['a', 'b', 'c'], 1); await flush(); const slot = clocks.a.playing ? 'a' : 'b';
    emit({ type: 'error', slot, reason: 'network' }); emit({ type: 'error', slot, reason: 'network' });
    player.remove(player.getSnapshot().queue[0]!.id); player.seek(30); player.toggle(); await vi.advanceTimersByTimeAsync(5000);
    expect(player.getSnapshot()).toMatchObject({ currentIndex: 0, trackId: 'b', playing: false, position: 30 }); expect([clocks.a.playing, clocks.b.playing]).toEqual([false, false]);
    player.toggle(); await flush(); expect(player.getSnapshot().playing).toBe(true); expect(clocks.a.playing || clocks.b.playing).toBe(true); player.dispose();
  });
  it('loads the next track again when another one took its slot meanwhile', async () => {
    const { player, calls } = setup({ fail: new Set(['c']) }); player.play(['a', 'b']); await flush();
    player.enqueue('c', true); await flush(); player.next(); await vi.advanceTimersByTimeAsync(400); expect(player.getSnapshot().trackId).toBe('b');
    const started = calls.filter(call => call.startsWith('start:')).at(-1)!.slice(6), before = calls.slice(0, calls.lastIndexOf(`start:${started}`));
    expect(before.filter(call => call.startsWith(`prepare:${started}:`)).at(-1)).toBe(`prepare:${started}:b`); player.dispose();
  });
  it('after a restart keeps the queue without missing tracks and can still undo the shuffle', async () => {
    const values = new Map<string, string>(), storage = { getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => void values.set(key, value) };
    const first = setup({ storage }).player; first.play(['a', 'b', 'c', 'd']); await flush(); first.setShuffle(true); first.dispose();
    const saved = JSON.parse(values.get('ss_player_v2')!); saved.queue.splice(1, 0, { id: 'queue-99', trackId: 'gone' }); values.set('ss_player_v2', JSON.stringify(saved));
    const { player } = setup({ storage }); expect(player.getSnapshot()).toMatchObject({ trackId: 'a', currentIndex: 0, shuffle: true }); expect(player.getSnapshot().queue).toHaveLength(4);
    player.setShuffle(false); expect(player.getSnapshot().queue.map(item => item.trackId)).toEqual(['a', 'b', 'c', 'd']); player.dispose();
  });
  it('starts, seeks and ends a trimmed track around its cuts', async () => {
    const { player, trims, sent, clocks } = setup();
    trims.set('a', [[0, 10], [40, 60], [90, 100]]);
    player.play(['a', 'b']); await flush();
    expect(sent.get('a')).toEqual([[0, 10], [40, 60], [90, 1e6]]); expect(clocks.b.position).toBe(10);
    player.seek(45); expect(clocks.b.position).toBe(60);
    clocks.b.position = 90.1; vi.advanceTimersByTime(100); expect(player.getSnapshot().trackId).toBe('a');
    clocks.b.ended = true; vi.advanceTimersByTime(100); await flush(); expect(player.getSnapshot().trackId).toBe('b'); player.dispose();
  });
  it('crossfades at the trimmed end into the trimmed beginning', async () => {
    const { player, trims, clocks } = setup({ crossfade: 3 });
    trims.set('a', [[80, 100]]); trims.set('b', [[0, 15]]);
    player.play(['a', 'b']); await flush();
    clocks.b.position = 76; vi.advanceTimersByTime(100); expect(player.getSnapshot().trackId).toBe('a');
    clocks.b.position = 77.2; vi.advanceTimersByTime(100); expect(player.getSnapshot().trackId).toBe('b'); expect(clocks.a.position).toBe(15); player.dispose();
  });
  it('starts at the first line, also when the text is found a little later, and leaves a sought track alone', async () => {
    const starts: Record<string, number | undefined> = { b: 30 }, { player, clocks } = setup({ intro: id => starts[id] });
    player.play(['a', 'b']); await flush(); expect(clocks.b.position).toBe(0);
    clocks.b.position = 2; vi.advanceTimersByTime(100); starts.a = 20; vi.advanceTimersByTime(100); expect(clocks.b.position).toBe(20);
    player.seek(0); vi.advanceTimersByTime(200); expect(clocks.b.position).toBe(0);
    player.next(); await vi.advanceTimersByTimeAsync(400); expect(clocks.a.position).toBe(30); player.dispose();
  });
  it('ends the crossfade into a skipped intro at the first line', async () => {
    const { player, clocks } = setup({ crossfade: 3, intro: id => id === 'b' ? 30 : 0 });
    player.play(['a', 'b']); await flush(); clocks.b.position = 97.2; vi.advanceTimersByTime(100);
    expect(player.getSnapshot().trackId).toBe('b'); expect(clocks.a.position).toBeCloseTo(27, 0); player.dispose();
  });
  it('repeats the track with unsaved cuts and forgets them afterwards', async () => {
    const { player, sent, loops } = setup();
    player.play(['a', 'b']); await flush(); player.previewCuts!([[20, 30]]);
    expect(sent.get('a')).toEqual([[20, 30]]); expect(loops.b).toBe(true);
    player.next(); await flush(); expect(sent.get('a')).toEqual([]);
    await vi.advanceTimersByTimeAsync(400); expect(loops).toEqual({ a: false, b: false }); player.dispose();
  });
  it('never changes the normalization gain in the middle of a playing track', async () => {
    const { player, volume, levels } = setup();
    player.play(['a', 'b']); await flush(); expect(player.getSnapshot().resolving).toBe(false);
    // The level of the next, preloaded track is applied to its slot before it starts.
    levels.get('b')!(-8); await flush(); expect(volume.a).toBeCloseTo(10 ** (-6 / 20), 3); expect(volume.b).toBe(1);
    // The playing track was measured after it had been heard for a while: it keeps its volume…
    vi.advanceTimersByTime(5000); levels.get('a')!(-6); await flush(); expect(volume.b).toBe(1);
    // …and gets the measured one the next time it starts.
    player.next(); await vi.advanceTimersByTimeAsync(400); player.previous(false); await vi.advanceTimersByTimeAsync(400);
    expect(player.getSnapshot().trackId).toBe('a'); expect(Math.min(volume.a, volume.b)).toBeCloseTo(10 ** (-8 / 20), 3);
    player.dispose();
  });
  it('keeps the initial gain when the measurement arrives just after playback starts', async () => {
    const { player, volume, levels } = setup();
    player.play(['a']); await flush(); levels.get('a')!(-8); await flush(); expect(volume.b).toBe(1); player.dispose();
  });
  it('moves on by the engine\'s "ended" event without waiting for a timer', async () => {
    const { player, emit, clocks } = setup();
    player.play(['a', 'b']); await flush(); clocks.b.ended = true; emit({ type: 'ended', slot: 'b' }); await flush();
    expect(player.getSnapshot().trackId).toBe('b'); expect(player.getSnapshot().playing).toBe(true); player.dispose();
  });
  it('keeps the fading slot until a manual switch and an immediate seek have settled', async () => {
    const { player, calls, clocks } = setup();
    player.play(['a', 'b', 'c']); await flush();
    player.next(); player.seek(35); await flush();
    expect(calls).not.toContain('prepare:b:c');
    await vi.advanceTimersByTimeAsync(310);
    expect(clocks.a.position).toBeCloseTo(35, 0);
    expect(calls.indexOf('prepare:b:c')).toBeGreaterThan(calls.lastIndexOf('stop:b'));
    player.next(); await vi.advanceTimersByTimeAsync(310);
    expect(player.getSnapshot().trackId).toBe('c');
    expect(clocks.b.playing).toBe(true);
    player.dispose();
  });
  it('forgets a preloaded track whose slot failed and prepares it again', async () => {
    const { player, emit, calls } = setup();
    player.play(['a', 'b']); await flush(); expect(calls.filter(call => call === 'prepare:a:b')).toHaveLength(1);
    emit({ type: 'error', slot: 'a', reason: 'network' }); await flush(); expect(player.getSnapshot().playing).toBe(true); expect(player.getSnapshot().trackId).toBe('a');
    await vi.advanceTimersByTimeAsync(9000); expect(calls.filter(call => call === 'prepare:a:b')).toHaveLength(2); player.dispose();
  });
  it('skips a track that cannot be played when the queue advances by itself', async () => {
    const { player, emit } = setup({ fail: new Set(['b']) });
    player.play(['a', 'b', 'c']); await flush(); emit({ type: 'ended', slot: 'b' }); await vi.advanceTimersByTimeAsync(20_000);
    expect(player.getSnapshot().trackId).toBe('c'); expect(player.getSnapshot().playing).toBe(true); player.dispose();
  });
  it('checks the next track while the current one plays and prepares the one after it instead', async () => {
    const { player, emit, calls } = setup({ fail: new Set(['b']) });
    player.play(['a', 'b', 'c']); await flush();
    // b is gone: c is already prepared in the free slot while a still plays.
    expect(calls).toContain('prepare:a:b'); expect(calls).toContain('prepare:a:c'); expect(player.getSnapshot().trackId).toBe('a');
    const before = calls.length; emit({ type: 'ended', slot: 'b' }); await flush();
    expect(player.getSnapshot().trackId).toBe('c'); expect(calls.slice(before).filter(call => call.startsWith('prepare'))).toEqual([]); player.dispose();
  });
  it('follows a pause and resume the engine made by itself instead of sending them back', async () => {
    const { player, calls, clocks, emit } = setup({ sync: true });
    player.play(['a', 'b']); await flush(); await vi.advanceTimersByTimeAsync(400);
    const slot = calls.filter(call => call.startsWith('start:')).at(-1)!.slice(6) as AudioSlot;
    const before = calls.length;
    clocks[slot].playing = false; emit({ type: 'pause', slot }); await flush();
    expect(player.getSnapshot().playing).toBe(false);
    clocks[slot].playing = true; emit({ type: 'play', slot }); await flush();
    expect(player.getSnapshot().playing).toBe(true);
    expect(calls.slice(before).filter(call => call.startsWith('start') || call.startsWith('stop'))).toEqual([]); player.dispose();
  });
});
