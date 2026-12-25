import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { artistNames, createStats, STATS_OPEN_KEY } from '../../../../src/core/library/stats';
import type { PlayerState, Track } from '../../../../src/core/types';

const track = (id: string, artist: string, duration = 200): Track => ({ id, title: id.toUpperCase(), artist: { id: artist, name: artist, artwork: { seed: 1, variant: 'ribbon' } }, duration, sources: [{ kind: 'sc', externalId: id }], explicit: false, liked: false, downloaded: false, addedAt: 0, artwork: { seed: 1, variant: 'ribbon' } } as Track);
const tracks = new Map([track('a', 'Band'), track('b', 'Band'), track('c', 'Solo')].map(item => [item.id, item]));
function setup(storage = new Map<string, string>()) {
  let state: PlayerState = { queue: [], currentIndex: -1, trackId: null, position: 0, playing: false, shuffle: false, repeat: 'off' };
  const listeners = new Set<(state: PlayerState) => void>();
  const store = { getItem: (key: string) => storage.get(key) ?? null, setItem: (key: string, value: string) => void storage.set(key, value) };
  const stats = createStats({ library: { getTrack: id => tracks.get(id), getSnapshot: () => ({ tracks: [...tracks.values()], playlists: [], recommendations: [], history: [] }) }, player: { getSnapshot: () => state, subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); } }, storage: store, device: 'phone' });
  const set = (next: Partial<PlayerState>) => { state = { ...state, ...next }; for (const listener of listeners) listener(state); };
  /** Plays `seconds` of the current track in one-second ticks. */
  const play = (seconds: number) => { for (let i = 0; i < seconds; i++) { vi.advanceTimersByTime(1000); set({ position: state.position + 1 }); } };
  return { stats, set, play, storage };
}

describe('listening stats', () => {
  beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(new Date(2026, 11, 12, 13, 0)); });
  afterEach(() => vi.useRealTimers());

  it('counts heard time, plays and skips, and ignores seeks forward', () => {
    const { stats, set, play } = setup();
    set({ trackId: 'a', playing: true, position: 0 }); play(120);
    set({ trackId: 'b', position: 0 }); play(10);
    set({ position: 150 }); play(5);
    set({ trackId: 'c', position: 0 }); play(40);
    set({ playing: false }); stats.flush();
    const report = stats.report('week');
    expect(report.plays).toBe(2);
    expect(report.seconds).toBe(175);
    expect(report.topTracks.map(item => item.id)).toEqual(['a', 'c']);
    expect(report.topArtists.map(item => [item.name, item.plays])).toEqual([['Band', 1], ['Solo', 1]]);
    expect(artistNames('A, B feat. C & D')).toEqual(['A', 'B', 'C', 'D']);
    expect(report.sources).toEqual([{ kind: 'sc', seconds: 175 }]);
    expect(report.hours[13]).toBe(175);
  });

  it('starts a new listen when the same track repeats', () => {
    const { stats, set, play } = setup();
    set({ trackId: 'a', playing: true, position: 0 }); play(198);
    vi.advanceTimersByTime(1000); set({ position: 0 }); play(100);
    set({ trackId: null, playing: false });
    expect(stats.report('week').topTracks[0]).toEqual({ id: 'a', plays: 2, seconds: 298 });
  });

  it('keeps a listen that was open when the app closed', () => {
    const first = setup();
    first.set({ trackId: 'a', playing: true, position: 0 }); first.play(60); first.stats.flush();
    expect(first.storage.get(STATS_OPEN_KEY)).toContain('"a"');
    const second = setup(first.storage);
    expect(second.stats.report('all').plays).toBe(1);
    expect(second.storage.get(STATS_OPEN_KEY)).toBe('null');
  });

  it('tells finished tracks from skipped ones and forgets slowly', () => {
    const { stats, set, play } = setup();
    set({ trackId: 'a', playing: true, position: 0 }); play(190);
    set({ trackId: 'b', position: 0 }); play(20);
    set({ trackId: 'c', position: 0 }); play(1);
    set({ trackId: null, playing: false });
    const taste = stats.taste();
    expect(taste.get('a')!.finished).toBeCloseTo(1, 2); expect(taste.get('b')!.skipped).toBeCloseTo(1, 2); expect(taste.get('c')!.skipped).toBeCloseTo(.1, 2);
    expect(stats.taste(Date.now() + 30 * 86_400_000).get('a')!.finished).toBeCloseTo(.5, 2);
  });

  it('finds streaks and the busiest day', () => {
    const { stats, set, play } = setup();
    for (const day of [8, 9, 10, 12]) { vi.setSystemTime(new Date(2026, 11, day, 20, 0)); set({ trackId: day % 2 ? 'a' : 'b', playing: true, position: 0 }); play(day === 9 ? 90 : 40); set({ trackId: null }); }
    const report = stats.report('month');
    expect(report.streak).toBe(3);
    expect(report.currentStreak).toBe(1);
    expect(report.busiestDay).toEqual({ day: '2026-12-09', seconds: 90 });
  });
});
