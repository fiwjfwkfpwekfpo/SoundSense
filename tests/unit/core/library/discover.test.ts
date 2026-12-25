import { describe, expect, it, vi } from 'vitest';
import type { PlayerApi, SettingsApi } from '../../../../src/core/api';
import { createDiscover } from '../../../../src/core/library/discover';
import type { PlayerState, QueueEntry, Track } from '../../../../src/core/types';

function setup({ chance = 20, rolls, liked = true, fresh = 30, dj = false }: { chance?: number; rolls?: number[]; liked?: boolean; fresh?: number; dj?: boolean } = {}) {
  let sequence = 0, stock = fresh; const entry = (trackId: string, extra: Partial<QueueEntry> = {}): QueueEntry => ({ id: `q${++sequence}`, trackId, ...extra });
  let state: PlayerState = { queue: Array.from({ length: 40 }, (_, i) => entry(`l${i}`)), currentIndex: 0, trackId: 'l0', position: 0, playing: true, shuffle: true, repeat: 'off' };
  const listeners = new Set<(state: PlayerState) => void>(), watchers = new Set<() => void>(), values: Record<string, unknown> = { discover: chance, dj }, heard = new Map<string, unknown>();
  const set = (next: Partial<PlayerState>) => { state = { ...state, ...next }; for (const listener of listeners) listener(state); };
  const player = { getSnapshot: () => state, subscribe(listener: (state: PlayerState) => void) { listeners.add(listener); return () => listeners.delete(listener); }, setUpcoming(items: readonly QueueEntry[]) { set({ queue: [...state.queue.slice(0, state.currentIndex + 1), ...items.map(item => item.id ? item : entry(item.trackId, item))] }); } } as unknown as PlayerApi;
  const refresh = vi.fn(async () => {}), made = new Set<(state: { phase: 'ready'; updatedAt: number }) => void>(), settings = { getSnapshot: () => values, subscribe(listener: () => void) { watchers.add(listener); return () => watchers.delete(listener); } } as unknown as SettingsApi;
  const library = { getTrack: (id: string) => ({ id, liked: id.startsWith('l') && liked }) as Track, getSnapshot: () => ({ recommendations: Array.from({ length: stock }, (_, i) => `n${i}`) }) as never };
  createDiscover({ player, library, settings, recommendations: { refresh, subscribe: listener => { made.add(listener as never); return () => {}; } }, heard: () => heard, random: rolls ? () => rolls.shift() ?? 1 : undefined });
  return { refill(count: number) { stock = count; for (const listener of made) listener({ phase: 'ready', updatedAt: 0 }); }, set, refresh, heard, state: () => state, next: () => { const index = state.currentIndex + 1; set({ currentIndex: index, trackId: state.queue[index]!.trackId }); }, setting(key: string, value: unknown) { values[key] = value; for (const watcher of watchers) watcher(); }, fresh: () => state.queue.filter(item => item.fresh).map(item => item.trackId) };
}

describe('new music among likes', () => {
  it('puts a recommendation next when the chance falls out', () => {
    const { state, fresh } = setup({ rolls: [0, 1] });
    expect(state().queue.slice(0, 3).map(item => item.trackId)).toEqual(['l0', 'n0', 'l1']); expect(fresh()).toEqual(['n0']);
  });
  it('keeps the chosen share over a long listen', () => {
    let news = 0, all = 0;
    for (let run = 0; run < 60; run++) { const test = setup({ chance: 25, fresh: 60 }); for (let i = 0; i < 30; i++) { test.next(); all++; if (test.state().queue[test.state().currentIndex]!.fresh) news++; } }
    expect(news / all).toBeGreaterThan(.2); expect(news / all).toBeLessThan(.3);
  });
  it('decides one place at a time for the DJ mode', () => {
    const { state, next, fresh } = setup({ dj: true, rolls: [1, 0, 1] });
    expect(fresh()).toEqual([]); next(); expect(state().queue.slice(1, 3).map(item => item.trackId)).toEqual(['l1', 'n0']);
  });
  it('leaves other playlists and ordinary order alone and takes new tracks back when switched off', () => {
    expect(setup({ liked: false, chance: 50 }).fresh()).toEqual([]);
    const { set, setting, fresh } = setup({ rolls: [0, 1, 0, 1] }); expect(fresh()).toHaveLength(2);
    set({ shuffle: false }); expect(fresh()).toEqual([]);
    set({ shuffle: true }); setting('discover', 0); expect(fresh()).toEqual([]);
  });
  it('waits for the list when there is nothing new and fills the places afterwards', () => {
    const { fresh, refill, refresh } = setup({ fresh: 0, rolls: [0, 1] }); expect(fresh()).toEqual([]); expect(refresh).toHaveBeenCalledOnce();
    refill(10); expect(fresh()).toEqual(['n0']);
  });
  it('asks for more when few new tracks are left', () => {
    expect(setup({ fresh: 2, rolls: [1] }).refresh).toHaveBeenCalledOnce(); expect(setup({ rolls: [1] }).refresh).not.toHaveBeenCalled();
  });
});
