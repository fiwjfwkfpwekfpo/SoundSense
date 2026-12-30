import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { recoverStream } from '../../../../src/platform/audio/stream-recovery';

const kind = { Events: { ERROR: 'error', FRAG_LOADED: 'loaded' }, ErrorTypes: { MEDIA_ERROR: 'mediaError', NETWORK_ERROR: 'networkError' } } as never;
beforeEach(() => { vi.useFakeTimers(); }); afterEach(() => { vi.useRealTimers(); });
function setup() {
  const handlers = new Map<string, (event: string, data: unknown) => void>(), events = new EventTarget();
  const player = { on: (name: string, run: never) => { handlers.set(name, run); }, off: (name: string) => { handlers.delete(name); }, startLoad: vi.fn(), recoverMediaError: vi.fn() };
  const media = { readyState: 4, paused: false, addEventListener: events.addEventListener.bind(events), removeEventListener: events.removeEventListener.bind(events) }, fail = vi.fn();
  const stop = recoverStream(kind, player as never, media as never, fail);
  return { player, media, fail, stop, error: (type: string, fatal = true) => handlers.get('error')?.('error', { type, fatal }), loaded: () => handlers.get('loaded')?.('loaded', {}), waiting: () => events.dispatchEvent(new Event('waiting')) };
}
it('goes on loading while the loaded part still plays', () => {
  const { player, fail, error, loaded, waiting } = setup();
  error('networkError'); vi.advanceTimersByTime(3000); expect(player.startLoad).toHaveBeenCalledTimes(1);
  error('networkError'); vi.advanceTimersByTime(5999); expect(player.startLoad).toHaveBeenCalledTimes(1); vi.advanceTimersByTime(1); expect(player.startLoad).toHaveBeenCalledTimes(2);
  loaded(); waiting(); vi.advanceTimersByTime(60_000); expect(fail).not.toHaveBeenCalled(); expect(player.startLoad).toHaveBeenCalledTimes(2);
});
it('asks for a fresh link when the sound runs out, once', () => {
  const { fail, error, waiting } = setup();
  error('networkError'); expect(fail).not.toHaveBeenCalled(); waiting(); waiting(); error('networkError'); expect(fail.mock.calls).toEqual([['network']]);
});
it('does not disturb a paused track and stops with its stream', () => {
  const { player, media, fail, stop, error, waiting } = setup(); media.paused = true; media.readyState = 2;
  error('networkError'); waiting(); expect(fail).not.toHaveBeenCalled();
  stop(); vi.advanceTimersByTime(60_000); expect(player.startLoad).not.toHaveBeenCalled();
});
it('resets the decoder once and ignores errors that are not fatal', () => {
  const { player, fail, error } = setup();
  error('networkError', false); error('mediaError'); expect(player.recoverMediaError).toHaveBeenCalledTimes(1); expect(fail).not.toHaveBeenCalled();
  error('mediaError'); expect(fail.mock.calls).toEqual([['decoder']]);
});
