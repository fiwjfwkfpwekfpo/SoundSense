import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createDj, type DjModels, type DjPort } from '../../../../src/core/dj/dj';
import type { TrackProfile } from '../../../../src/core/dj/mix';
import { createPlayer } from '../../../../src/core/playback/player';
import { createSettings } from '../../../../src/core/settings/settings';
import type { AudioEngine, AudioSlot } from '../../../../src/core/audio/audio-engine';
import type { LibraryApi } from '../../../../src/core/api';
import type { Track } from '../../../../src/core/types';

const LENGTH = 180, beat = .5, fill = (value: number, count: number) => Array.from({ length: count }, () => value);
const profile = (tempo = beat): TrackProfile => ({ start: 0, end: LENGTH, beat: tempo, tonic: 0, minor: true, head: { first: 0, full: fill(1, 40), low: fill(.8, 40) }, tail: { first: LENGTH - 60, full: fill(1, Math.floor(60 / (tempo * 4))), low: fill(.8, Math.floor(60 / (tempo * 4))) } });
/** Tracks "x…" match each other, all the others have a tempo of their own. */
function setup(ids: string[], values: Record<string, boolean | string>, history: string[] = [], analysed = false) {
  const tracks = new Map(ids.map(id => [id, { id, title: id, artist: { id, name: id }, duration: LENGTH, artwork: {}, liked: false, sources: [] } as unknown as Track]));
  const library = { getTrack: (id: string) => tracks.get(id), recordPlay(id: string) { history.unshift(id); }, getSnapshot: () => ({ history }), getWaveform: async () => null } as unknown as LibraryApi;
  const settings = createSettings({ crossfade: 3, normalize: false, waveform: false, dj: true, djShuffle: true, djOrdered: true, djSkip: false, ...values });
  const base = (id: string) => { const value = profile(id.startsWith('x') ? beat : .3 + .03 * ids.indexOf(id)); return id.endsWith('!') ? { ...value, head: { ...value.head, low: value.head.low.map((level, bar) => bar < 4 ? 0 : level) } } : value; };
  const ready: DjModels = { phase: 'ready', bytes: 1, total: 1 }, asked: string[] = [], sides: unknown[] = [];
  const port: DjPort = { state: async () => ready, download: async () => true, cancel: async () => {}, remove: async () => {}, onChange: () => () => {}, known: async wanted => analysed ? Object.fromEntries(wanted.map(id => [id, base(id)])) : {},
    async profile(id, side) { sides.push(side); asked.push(id); const value = base(id); if (side) value[side] = { ...value[side], vocal: value[side].full.map(() => 0) }; return value; } };
  const started: Partial<Record<AudioSlot, { at: number; position: number }>> = {}, mixes: number[] = [], fades: number[] = [];
  const audio: AudioEngine = {
    async prepare() {}, start(slot, position) { started[slot] = { at: performance.now(), position }; }, pause() {}, stop(slot) { delete started[slot]; }, seek(slot, position) { if (started[slot]) started[slot] = { at: performance.now(), position }; }, gain() {}, fadeOut() {}, dispose() {},
    clock: slot => { const from = started[slot]; return { position: from ? from.position + (performance.now() - from.at) / 1000 : 0, playing: !!from, ended: false, buffering: false }; },
    crossfade(_from, to, seconds, position) { fades.push(seconds); this.start(to, position); }, mix(_from, to, mix) { mixes.push(mix.seconds); this.start(to, mix.from); },
  };
  const dj = createDj({ port, library, settings }), player = createPlayer(library, settings, audio, undefined, undefined, undefined, dj); dj.attach(player);
  return { player, dj, mixes, fades, asked, sides, current: () => player.getSnapshot().trackId, following: () => player.getSnapshot().queue[player.getSnapshot().currentIndex + 1]!.trackId };
}
describe('DJ mode', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });
  const wait = (ms: number) => vi.advanceTimersByTimeAsync(ms);
  it('on shuffle brings a matching track next and mixes into it', async () => {
    const { player, mixes, current, following } = setup(['x1', 'a', 'b', 'c', 'x2', 'd'], {});
    player.play(['x1', 'a', 'b', 'c', 'x2', 'd']); player.setShuffle(true); await wait(2000);
    expect(following()).toBe('x2');
    player.seek(LENGTH - 45); await wait(45_000); expect(current()).toBe('x2'); expect(mixes).toHaveLength(1); player.dispose();
  });
  it('leaves a track the listener put next', async () => {
    const { player, following } = setup(['x1', 'a', 'b', 'x2'], {});
    player.play(['x1', 'a', 'x2']); player.setShuffle(true); player.enqueue('b', true); await wait(2000);
    expect(following()).toBe('b'); player.dispose();
  });
  it('in order keeps the queue and mixes only neighbours that match', async () => {
    const { player, mixes, fades, following, current } = setup(['x1', 'x2', 'a', 'x3'], {});
    player.play(['x1', 'x2', 'a', 'x3']); await wait(2000); expect(following()).toBe('x2');
    player.seek(LENGTH - 45); await wait(45_000); expect(current()).toBe('x2'); expect(mixes).toHaveLength(1);
    await wait(2000); expect(following()).toBe('a'); player.seek(LENGTH - 5); await wait(8000);
    expect(current()).toBe('a'); expect(mixes).toHaveLength(1); expect(fades).toHaveLength(1); player.dispose();
  });
  it('can be limited to one kind of order', async () => {
    const { player, dj, following } = setup(['x1', 'a', 'x2'], { djShuffle: false });
    player.play(['x1', 'a', 'x2']); player.setShuffle(true); await wait(2000); const next = following();
    await wait(5000); expect(following()).toBe(next); expect(dj.plan('x1', 'x2')).toBeNull(); player.dispose();
  });
  it('"next" jumps to a ready transition, a second press skips', async () => {
    const { player, current } = setup(['x1', 'x2', 'a'], { djSkip: true });
    player.play(['x1', 'x2', 'a']); await wait(2000); player.next();
    expect(current()).toBe('x1'); expect(player.getSnapshot().position).toBeGreaterThan(100); player.next(); await wait(500); expect(current()).toBe('x2');
    await wait(2000); player.next(); await wait(500); expect(current()).toBe('a'); player.dispose();
  });
  it('light: never asks for the voice network and still mixes at the edges', async () => {
    const { player, dj, sides, mixes } = setup(['x1', 'x2'], { djMode: 'light' });
    player.play(['x1', 'x2']); await wait(2000); expect(dj.plan('x1', 'x2')).not.toBeNull(); expect(sides.every(side => side === undefined)).toBe(true);
    player.seek(LENGTH - 25); await wait(25_000); expect(mixes).toHaveLength(1); player.dispose();
  });
  it('reports a ready transition and plays a past one again', async () => {
    const { player, dj, current } = setup(['x1', 'x2', 'a'], {});
    player.play(['x1', 'x2', 'a']); await wait(2000); expect(dj.report()).toMatchObject({ activity: 'ready', known: 1, waiting: 2 });
    player.cycleRepeat(); player.cycleRepeat(); expect(dj.report().activity).toBe('repeat'); player.cycleRepeat(); await wait(500);
    player.seek(LENGTH - 45); await wait(45_000); expect(current()).toBe('x2'); expect(dj.report().mixes).toHaveLength(1);
    expect(dj.replay('x1', 'x2')).toBe(true); expect(current()).toBe('x1'); expect(player.getSnapshot().position).toBeGreaterThan(100);
    expect(dj.replay('x2', 'x1')).toBe(false); player.dispose();
  });
  /** The queue as it was shuffled, and what the mode puts next: "x9!" fits better than the others. */
  async function chosen(ids: string[], history: string[] = []) {
    const { player, following } = setup(ids, {}, history, true); player.play(ids); player.setShuffle(true);
    const shuffled = player.getSnapshot().queue.slice(1).map(item => item.trackId); await wait(3000); const next = following(); player.dispose(); return { shuffled, next };
  }
  it('takes the first match of the shuffled queue, not the same best one every time', async () => {
    const seen = new Set<string>();
    for (let round = 0; round < 12; round++) { const { shuffled, next } = await chosen(['x1', 'a', 'x2', 'x3', 'b', 'x4', 'x9!']); expect(next).toBe(shuffled.find(id => id.startsWith('x'))); seen.add(next); }
    expect(seen.size).toBeGreaterThan(1);
  });
  it('does not bring forward what was heard lately', async () => {
    for (let round = 0; round < 8; round++) { const { shuffled, next } = await chosen(['x1', 'a', 'x2', 'b', 'c', 'd'], ['x2']); expect(next).toBe(shuffled[0]); }
  });
  it('keeps the shuffled order when nothing fits the playing track', async () => {
    const { shuffled, next } = await chosen(['a', 'b', 'c', 'x1', 'x2', 'x3']); expect(next).toBe(shuffled[0]);
  });
});
