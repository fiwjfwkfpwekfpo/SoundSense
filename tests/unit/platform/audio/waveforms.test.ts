import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { LibraryApi } from '../../../../src/core/api';
import type { Waveform } from '../../../../src/core/types';

const backend = vi.hoisted(() => ({ readStreamWaveform: vi.fn(), readWaveform: vi.fn(), cancelWaveform: vi.fn(async () => {}), addListener: vi.fn() }));
vi.mock('../../../../src/platform/system/desktop', () => ({ desktop: {}, isDesktop: () => true, desktopWaves: () => backend }));
const { createWaveforms } = await import('../../../../src/platform/audio/waveforms');
const wave: Waveform = { samples: [.2, .8, .4], status: 'ready' }, failed = (code: string) => Object.assign(new Error(code), { code });
const library = { getTrack: (id: string) => ({ id, duration: 100, sources: [id.startsWith('file') ? { kind: 'local', externalId: `/${id}` } : { kind: 'ya', externalId: id }] }) } as unknown as LibraryApi;
let progress: (data: Waveform & { uri: string }) => void;
beforeEach(() => { vi.useFakeTimers(); for (const mock of Object.values(backend)) mock.mockReset(); backend.cancelWaveform.mockResolvedValue(undefined); backend.addListener.mockImplementation((_name, listener) => { progress = listener; return Promise.resolve({ remove() {} }); }); });
afterEach(() => { vi.useRealTimers(); });

it('computes a wave once for everyone who asks', async () => {
  backend.readStreamWaveform.mockResolvedValue(wave); const waves = createWaveforms(library);
  expect(await Promise.all([waves.get('a'), waves.get('a')])).toEqual([wave, wave]); expect(await waves.get('a')).toEqual(wave); expect(backend.readStreamWaveform).toHaveBeenCalledTimes(1);
});
it('waits for a track the player has not opened yet', async () => {
  backend.readStreamWaveform.mockRejectedValueOnce(failed('NOT_READY')).mockRejectedValueOnce(failed('NOT_READY')).mockResolvedValue(wave);
  const pending = createWaveforms(library).get('a'); await vi.advanceTimersByTimeAsync(3000); expect(await pending).toEqual(wave);
});
it('builds a wave cut short by the network once more, and only once', async () => {
  backend.readStreamWaveform.mockRejectedValue(failed('INCOMPLETE')); const waves = createWaveforms(library), pending = waves.get('a'); await vi.advanceTimersByTimeAsync(10_000);
  expect(await pending).toBeNull(); expect(backend.readStreamWaveform).toHaveBeenCalledTimes(2);
  // A failure is not remembered: the next look tries again.
  backend.readStreamWaveform.mockResolvedValue(wave); expect(await waves.get('a')).toEqual(wave);
});
it('shows no wave rather than a flat line', async () => {
  backend.readStreamWaveform.mockResolvedValue({ samples: [0, 0, .001], status: 'ready' }); expect(await createWaveforms(library).get('a')).toBeNull();
});
it('decodes local files one at a time', async () => {
  const finish: (() => void)[] = []; backend.readWaveform.mockImplementation(() => new Promise(resolve => finish.push(() => resolve(wave)))); const waves = createWaveforms(library), both = [waves.get('file1'), waves.get('file2')];
  await vi.advanceTimersByTimeAsync(0); expect(finish).toHaveLength(1); finish[0]!(); await vi.advanceTimersByTimeAsync(0); expect(finish).toHaveLength(2); finish[1]!(); expect(await Promise.all(both)).toEqual([wave, wave]);
});
it('drops the work for tracks that are not needed any more', async () => {
  backend.readStreamWaveform.mockRejectedValue(failed('NOT_READY')); const waves = createWaveforms(library); waves.setTargets(['a']); const pending = waves.get('a');
  waves.setTargets(['b']); expect(backend.cancelWaveform).toHaveBeenCalledWith({ uri: 'stream:a' }); await vi.advanceTimersByTimeAsync(5000); expect(await pending).toBeNull(); expect(backend.readStreamWaveform).toHaveBeenCalledTimes(1);
});
it('shows a wave as it grows, but not the one measured only for loudness', async () => {
  const seen: Waveform[] = [], waves = createWaveforms(library); waves.subscribe('a', value => seen.push(value)); let finish!: (value: Waveform) => void;
  backend.readStreamWaveform.mockImplementation(() => new Promise(resolve => { finish = resolve; })); const shown = waves.get('a');
  progress({ ...wave, status: 'building', uri: 'stream:a' }); progress({ ...wave, uri: 'stream:b' }); expect(seen).toHaveLength(1); finish(wave); await shown;
  const loudness = waves.loudness('a'); await vi.advanceTimersByTimeAsync(0); progress({ ...wave, uri: 'stream:a' }); expect(seen).toHaveLength(1); finish({ ...wave, loudness: -14 } as Waveform); expect(await loudness).toBe(-14);
});
it('measures the rhythm of a track again when the known answer has none', async () => {
  backend.readStreamWaveform.mockImplementation(async options => ({ ...wave, loudness: -9, ...(options.rhythm ? { rhythm: btoa('\u0001\u00ff') } : {}) })); const waves = createWaveforms(library);
  expect(await waves.loudness('a')).toBe(-9); expect([...(await waves.rhythm('a'))!]).toEqual([1, 255]); expect(backend.readStreamWaveform).toHaveBeenCalledTimes(2);
});
