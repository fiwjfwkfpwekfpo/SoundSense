import { EventEmitter } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
vi.mock('electron', () => ({ net: {} }));
// A decoder that gives one second of sound at 1000 Hz in four blocks.
vi.mock('node:child_process', () => {
  const spawnSync = () => ({ status: 0 });
  const spawn = () => {
    const child = Object.assign(new EventEmitter(), { stdout: new EventEmitter(), stderr: Object.assign(new EventEmitter(), { setEncoding() {} }), kill() {} });
    queueMicrotask(() => {
      child.stderr.emit('data', 'Output #0, f32le\n  Stream #0:0: Audio: pcm_f32le, 1000 Hz, mono');
      const block = Buffer.alloc(1000); for (let index = 0; index < 250; index++) block.writeFloatLE(.5, index * 4);
      for (let index = 0; index < 4; index++) child.stdout.emit('data', block);
      child.emit('close', 0);
    });
    return child;
  };
  return { spawn, spawnSync, default: { spawn, spawnSync } };
});
import { createWaveforms } from '../../../desktop/media/waveform.mjs';

let data: string, now: number;
beforeEach(() => { data = mkdtempSync(join(tmpdir(), 'ss-wave-')); now = 1_000_000; vi.spyOn(Date, 'now').mockImplementation(() => now += 300); });
afterEach(() => { vi.restoreAllMocks(); rmSync(data, { recursive: true, force: true }); });
it('sends progress to the window only for a waveform it shows', async () => {
  const emit = vi.fn(), waves = createWaveforms({ data }, emit, undefined);
  const measured = await waves.readWaveform({ uri: 'file:///music/a.flac', duration: 1, loudness: true });
  expect(measured).toMatchObject({ status: 'ready' }); expect((measured as { loudness: number }).loudness).toBeCloseTo(-6.02, 1); expect(emit).not.toHaveBeenCalled();
  await waves.readWaveform({ uri: 'file:///music/b.flac', duration: 1 });
  expect(emit.mock.calls.map(([value]) => value.status)).toContain('building'); expect(emit.mock.calls.at(-1)![0]).toMatchObject({ status: 'ready' });
});
