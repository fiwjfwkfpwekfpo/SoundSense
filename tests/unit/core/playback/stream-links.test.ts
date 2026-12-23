import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createStreamLinks } from '../../../../src/core/playback/stream-links';
import type { AudioStream } from '../../../../src/core/audio/audio-engine';
import type { Track } from '../../../../src/core/types';

const track = (id: string, extra: Partial<Track> = {}) => ({ id, title: id, duration: 100, downloaded: false, sources: [{ kind: 'sc', externalId: id }], ...extra }) as unknown as Track;
const flush = async () => { for (let i = 0; i < 20; i++) await Promise.resolve(); };
function setup(options: { stored?: Record<string, string>; online?: boolean } = {}) {
  let count = 0;
  const resolve = vi.fn(async (item: Track): Promise<AudioStream> => ({ uri: `https://audio.test/${item.id}/${++count}` })), record = vi.fn();
  const links = createStreamLinks({ resolve, stored: async id => options.stored?.[id], online: () => options.online !== false, diagnostics: { record } as never });
  return { links, resolve, record };
}
describe('stream links resolved ahead of time', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });
  it('asks no service for a track that is already on this device', async () => {
    const { links, resolve, record } = setup({ stored: { a: 'soundsense-cache://a' } });
    links.prepare(track('a')); links.prepare(track('b', { downloaded: true })); await flush();
    expect(resolve).not.toHaveBeenCalled(); expect(await links.take(track('a'))).toBe('soundsense-cache://a');
    expect(record).toHaveBeenCalledWith('sources', 'lookahead.skipped', { trackId: 'a', reason: 'cached' });
  });
  it('sends nothing while offline', async () => {
    const { links, resolve } = setup({ online: false }); links.prepare(track('a')); await flush(); expect(resolve).not.toHaveBeenCalled();
  });
  it('shares a lookup in progress with the player and uses a ready link once', async () => {
    const { links, resolve } = setup();
    links.prepare(track('a')); links.prepare(track('a')); const first = await links.take(track('a'));
    expect(resolve).toHaveBeenCalledTimes(1); expect(first).toEqual({ uri: 'https://audio.test/a/1' });
    links.prepare(track('b')); await flush(); expect(links.peek('b')).toMatchObject({ uri: 'https://audio.test/b/2' });
    await links.take(track('b')); expect(resolve).toHaveBeenCalledTimes(2);
    await links.take(track('b')); expect(resolve).toHaveBeenCalledTimes(3);
  });
  it('resolves an expired link ahead of time again', async () => {
    const { links, resolve } = setup();
    links.prepare(track('a')); await flush(); vi.advanceTimersByTime(4 * 60_000 + 1);
    links.prepare(track('a')); await flush(); expect(resolve).toHaveBeenCalledTimes(2); expect(links.peek('a')).toBeDefined();
  });
  it('drops a link that arrives for a replaced track', async () => {
    const { links } = setup(); links.prepare(track('a')); links.forget('a'); await flush(); expect(links.peek('a')).toBeUndefined();
  });
});
