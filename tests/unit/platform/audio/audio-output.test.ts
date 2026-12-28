import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
vi.mock('@capacitor/core', () => ({ Capacitor: { isNativePlatform: () => false }, registerPlugin: () => ({}) }));
vi.mock('../../../../src/platform/audio/output-limiter', () => ({ connectOutput: async () => undefined }));
vi.mock('../../../../src/platform/audio/audio-effects', () => ({ createToneStage: () => ({ apply() {}, disconnect() {} }) }));
vi.mock('../../../../src/platform/storage/local-media', () => ({ mediaUrl: async (uri: string) => uri }));
import { createAudioEngine } from '../../../../src/platform/audio/audio-engine';
import type { Track } from '../../../../src/core/types';

class FakeContext {
  static last: FakeContext;
  state = 'suspended'; currentTime = 0; sampleRate = 48000; calls: string[] = [];
  constructor() { FakeContext.last = this; }
  createGain() { const param = { value: 0, cancelScheduledValues() {}, setValueAtTime() {}, linearRampToValueAtTime() {}, setTargetAtTime() {}, setValueCurveAtTime() {} }; return { gain: param, connect: (node: unknown) => node, disconnect() {} }; }
  createMediaElementSource() { return { connect: (node: unknown) => node, disconnect() {} }; }
  async resume() { this.state = 'running'; this.calls.push('resume'); }
  async suspend() { this.state = 'suspended'; this.calls.push('suspend'); }
  async close() { this.state = 'closed'; }
}
class FakeAudio extends EventTarget {
  paused = true; readyState = 4; currentTime = 0; src = '';
  async play() { this.paused = false; }
  pause() { this.paused = true; }
  load() {}
  removeAttribute() {}
  canPlayType() { return ''; }
}
const track = { id: 'a', title: 'a', duration: 10 } as unknown as Track;
describe('desktop audio output', () => {
  beforeEach(() => { vi.useFakeTimers(); vi.stubGlobal('AudioContext', FakeContext); vi.stubGlobal('Audio', FakeAudio); });
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });
  it('jumps over a cut and stops at a trimmed end', async () => {
    const media: FakeAudio[] = []; vi.stubGlobal('Audio', class extends FakeAudio { playbackRate = 1; duration = 10; loop = false; constructor() { super(); media.push(this); } });
    const engine = createAudioEngine(async () => 'https://audio.test/a.mp3'), run = async (from: number, to: number) => { for (let at = from; at < to && !media[0]!.paused; at += .01) { media[0]!.currentTime += .01; await vi.advanceTimersByTimeAsync(10); } };
    engine.cuts!('a', [[0, 1], [2, 5], [8, 1e6]]);
    await engine.prepare('a', track); engine.start('a', 0); expect(media[0]!.currentTime).toBe(1);
    await run(1, 2.1); expect(media[0]!.currentTime).toBeGreaterThanOrEqual(5); expect(media[0]!.currentTime).toBeLessThan(5.2); media[0]!.dispatchEvent(new Event('seeked'));
    engine.seek('a', 3); expect(media[0]!.currentTime).toBe(5);
    await run(5, 9); expect(engine.clock!('a')).toMatchObject({ ended: true, playing: false }); expect(media[0]!.currentTime).toBeLessThan(8.1);
    engine.dispose();
  });
  it('sleeps after a pause and wakes before the next sound', async () => {
    const engine = createAudioEngine(async () => 'https://audio.test/a.mp3'), context = FakeContext.last;
    await engine.prepare('a', track); engine.start('a', 0); await engine.prepare('b', track, 'preload'); engine.stop('b');
    await vi.advanceTimersByTimeAsync(60_000); expect(context.calls).toEqual(['resume']);
    engine.pause('a'); await vi.advanceTimersByTimeAsync(9000); engine.start('a', 5); await vi.advanceTimersByTimeAsync(60_000); expect(context.calls).toEqual(['resume', 'resume']);
    engine.pause('a'); await vi.advanceTimersByTimeAsync(10_000); expect(context.state).toBe('suspended');
    engine.start('a', 5); expect(context.state).toBe('running');
    engine.pause('a'); engine.dispose(); await vi.advanceTimersByTimeAsync(20_000); expect(context.calls.filter(call => call === 'suspend')).toHaveLength(1);
  });
});
