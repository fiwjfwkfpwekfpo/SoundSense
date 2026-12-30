import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { AudioEvent } from '../../../../src/core/audio/audio-engine';
import type { Track } from '../../../../src/core/types';

const native = vi.hoisted(() => ({ prepare: vi.fn(), command: vi.fn(), sync: vi.fn(), addListener: vi.fn() }));
vi.mock('@capacitor/core', () => ({ Capacitor: { isNativePlatform: () => true, getPlatform: () => 'android' }, registerPlugin: () => native }));
const { createAudioEngine } = await import('../../../../src/platform/audio/audio-engine');
const track = (id: string) => ({ id, title: id, artist: { name: 'x' }, duration: 100, artwork: {}, sources: [{ kind: 'sc', externalId: id }] }) as unknown as Track;
let tell: Record<string, (value: Record<string, unknown>) => void>;
const sent = (action: string) => native.command.mock.calls.map(([options]) => options).filter(options => options.action === action);
beforeEach(() => { vi.useFakeTimers(); tell = {}; native.prepare.mockReset().mockResolvedValue(undefined); native.command.mockReset().mockResolvedValue(undefined); native.sync.mockReset(); native.addListener.mockReset().mockImplementation((name, listener) => { tell[name] = listener; return Promise.resolve({ remove: async () => {} }); }); });
afterEach(() => { vi.useRealTimers(); });
const playing = { slot: 'a', position: 10, playing: true, ended: false, buffering: false };

it('answers a fresh decision of the service at once and passes a late one on as history', () => {
  const engine = createAudioEngine(async () => 'https://x/a.mp3'), events: AudioEvent[] = []; engine.subscribe!(event => events.push(event));
  tell.action!({ type: 'next', id: 1, at: Date.now() }); tell.action!({ type: 'next', id: 2, at: Date.now() - 5000 });
  expect(sent('ack').map(options => options.id)).toEqual([1]); expect(events.map(event => !!event.stale)).toEqual([false, true]);
});
it('does not trust a position report that waited while the page was frozen', () => {
  const engine = createAudioEngine(async () => 'https://x/a.mp3');
  tell.state!({ ...playing, at: Date.now() }); expect(engine.clock!('a')).toMatchObject({ stale: false, playing: true }); tell.state!({ ...playing, at: Date.now() - 60_000 }); expect(engine.clock!('a').stale).toBe(true);
});
it('runs the clock on between reports, but not while buffering and not for long', () => {
  const engine = createAudioEngine(async () => 'https://x/a.mp3'); tell.state!({ ...playing, at: Date.now() });
  vi.advanceTimersByTime(500); expect(engine.clock!('a').position).toBeCloseTo(10.5, 1); vi.advanceTimersByTime(60_000); expect(engine.clock!('a').position).toBeLessThan(12);
  tell.state!({ ...playing, position: 30, buffering: true, at: Date.now() }); vi.advanceTimersByTime(1000); expect(engine.clock!('a').position).toBeCloseTo(30, 1);
});
it('takes the state of the service after a freeze', async () => {
  const slots = { a: { trackId: 'a', ready: true, playing: false, ended: true, buffering: false, position: 100 }, b: { trackId: 'b', ready: true, playing: true, ended: false, buffering: false, position: 42, rate: 1.25 } }; native.sync.mockResolvedValue({ current: 'b', armed: '', slots });
  const engine = createAudioEngine(async () => 'https://x/a.mp3'); tell.state!({ ...playing, at: Date.now() - 60_000 });
  expect((await engine.sync!()).current).toBe('b'); expect(engine.clock!('a').stale).toBe(false); vi.advanceTimersByTime(1000); expect(engine.clock!('b')).toMatchObject({ rate: 1.25 }); expect(engine.clock!('b').position).toBeCloseTo(43.25, 1);
});
it('gives up a load that another one has replaced, and never sends it to the service', async () => {
  const answers: Record<string, (uri: string) => void> = {}, aborted: string[] = [];
  const engine = createAudioEngine((item, signal) => new Promise(resolve => { answers[item.id] = resolve; signal!.addEventListener('abort', () => aborted.push(item.id)); }));
  const first = engine.prepare('a', track('one')), second = engine.prepare('a', track('two')); answers.one!('https://x/one.mp3'); answers.two!('https://x/two.mp3');
  await expect(first).rejects.toMatchObject({ name: 'AbortError' }); await second; expect(aborted).toEqual(['one']); expect(native.prepare.mock.calls.map(([options]) => options.trackId)).toEqual(['two']); expect(sent('failure')).toEqual([]);
});
it('tells the notification why a track does not play, but keeps a failed preload to itself', async () => {
  const engine = createAudioEngine(async () => { throw Object.assign(new Error('gone'), { status: 404 }); }, { errorText: reason => `text ${reason}` });
  await expect(engine.prepare('a', track('one'), 'preload')).rejects.toThrow(); expect(sent('failure')).toEqual([]); expect(sent('select')).toEqual([]);
  await expect(engine.prepare('a', track('one'))).rejects.toThrow(); expect(sent('failure')).toEqual([{ action: 'failure', slot: 'a', reason: 'unavailable', message: 'text unavailable' }]);
});
it('sends the queue only when it changes, and again after a failure', async () => {
  const engine = createAudioEngine(async () => '', { peekStream: id => id === 'b' ? { uri: 'https://x/b.mp3', until: 5 } : undefined }), queue = { items: ['a', 'b'].map(id => ({ track: track(id), processing: { speed: 1, speedPitch: 1, pitch: 0, volume: 1 } })), crossfade: 3, auto: true } as unknown as Parameters<NonNullable<typeof engine.queue>>[0];
  engine.queue!(queue); engine.queue!({ ...queue }); expect(sent('queue')).toHaveLength(1); expect(sent('queue')[0].items[1].stream.uri).toBe('https://x/b.mp3'); expect(sent('queue')[0].items[0].stream).toBeUndefined();
  native.command.mockRejectedValueOnce(new Error('no service')); engine.queue!({ ...queue, crossfade: 5 }); await vi.advanceTimersByTimeAsync(0); engine.queue!({ ...queue, crossfade: 5 }); expect(sent('queue')).toHaveLength(3);
});
