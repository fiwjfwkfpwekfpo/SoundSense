import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createPlayer } from '../../../../src/core/playback/player';
import { createAudioSettings } from '../../../../src/core/audio/audio-settings';
import { createSettings } from '../../../../src/core/settings/settings';
import type { AudioEngine, AudioSlot, EngineQueue } from '../../../../src/core/audio/audio-engine';
import type { LibraryApi } from '../../../../src/core/api';
import type { Track } from '../../../../src/core/types';

const ids = Array.from({ length: 30 }, (_, index) => `t${index}`);
function setup() {
  const tracks = new Map(ids.map(id => [id, { id, title: id, artist: { id: 'x', name: 'x' }, duration: 1000, artwork: {}, liked: false, sources: [{ kind: 'sc', externalId: id }] } as unknown as Track]));
  const getTrack = vi.fn((id: string) => tracks.get(id)), library = { getTrack, recordPlay() {}, getWaveform: async () => null } as unknown as LibraryApi;
  const settings = createSettings({ crossfade: 3, normalize: false, waveform: false }), processing = createAudioSettings(), queues: EngineQueue[] = [], writes: string[] = [];
  const started: Partial<Record<AudioSlot, { at: number; position: number }>> = {};
  const audio: AudioEngine = {
    async prepare() {}, start(slot, position) { started[slot] = { at: performance.now(), position }; }, pause() {}, stop(slot) { delete started[slot]; }, seek() {}, gain() {}, fadeOut() {}, processing() {}, dispose() {},
    clock: slot => { const from = started[slot]; return { position: from ? from.position + (performance.now() - from.at) / 1000 : 0, playing: !!from, ended: false, buffering: false }; },
    queue(queue) { queues.push(queue); },
  };
  const player = createPlayer(library, settings, audio, { getItem: () => null, setItem: key => { writes.push(key); } }, undefined, processing);
  return { player, getTrack, settings, processing, queues, writes };
}
describe('work done by the player on every tick', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });
  it('builds the engine queue when it changes, not on every tick', async () => {
    const { player, getTrack, settings, processing, queues } = setup();
    player.play(ids); await vi.advanceTimersByTimeAsync(1000);
    expect(queues.at(-1)!.items.map(item => item.track.id)).toEqual(ids.slice(0, 25));
    const sent = queues.length; getTrack.mockClear(); await vi.advanceTimersByTimeAsync(8000);
    // 100 ticks: a rebuild on each would look up 25 tracks every time.
    expect(queues).toHaveLength(sent); expect(getTrack.mock.calls.length).toBeLessThan(500);
    processing.set('speed', 1.25); await vi.advanceTimersByTimeAsync(100); expect(queues.at(-1)!.items[1]!.processing.speed).toBe(1.25);
    settings.set('crossfade', 7); await vi.advanceTimersByTimeAsync(100); expect(queues.at(-1)!.crossfade).toBe(7);
    player.setSleepTimer(30); expect(queues.at(-1)!.auto).toBe(false);
    player.remove(player.getSnapshot().queue[1]!.id); expect(queues.at(-1)!.items[1]!.track.id).toBe('t2');
    // Links resolved meanwhile still reach the engine every 15 s.
    const before = queues.length; await vi.advanceTimersByTimeAsync(16_000); expect(queues.length).toBe(before + 1);
    player.dispose();
  });
  it('writes the position every few seconds while playing and soon after a pause', async () => {
    const { player, writes } = setup(), positions = () => writes.filter(key => key === 'ss_player_position_v1').length;
    player.play(ids); await vi.advanceTimersByTimeAsync(1000); const before = positions();
    await vi.advanceTimersByTimeAsync(60_000); expect(positions() - before).toBeGreaterThanOrEqual(9); expect(positions() - before).toBeLessThanOrEqual(12);
    await vi.advanceTimersByTimeAsync(1000);
    const playing = positions(); player.toggle(); await vi.advanceTimersByTimeAsync(600); expect(positions()).toBe(playing + 1);
    await vi.advanceTimersByTimeAsync(60_000); expect(positions()).toBe(playing + 1); player.dispose();
  });
});
