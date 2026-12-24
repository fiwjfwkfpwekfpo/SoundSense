import type { AudioStream } from '../audio/audio-engine';
import type { DiagnosticsApi } from '../diagnostics/diagnostics';
import type { Operation } from '../diagnostics/operation';
import type { Track } from '../types';

type Stored = AudioStream | string;
interface Options {
  resolve(track: Track, signal?: AbortSignal, load?: Operation | string): Promise<AudioStream>;
  /** The copy on this device, when there is one. */
  stored(id: string): Promise<Stored | undefined>;
  online(): boolean;
  diagnostics?: DiagnosticsApi;
}
const LIMIT = 8;
const linkLifetime = (uri: string) => { try { const expire = Number(new URL(uri).searchParams.get('expire')); if (expire > 0) return Math.min(expire * 1000 - 120_000, Date.now() + 60 * 60_000); } catch {} return Date.now() + 4 * 60_000; };
/**
 * Resolved stream links are kept briefly so skipping back and forth starts instantly.
 * An entry is used once: if that link fails, the player's retry resolves a fresh one.
 */
export function createStreamLinks({ resolve, stored, online, diagnostics }: Options) {
  const ready = new Map<string, { value: AudioStream; until: number }>(), pending = new Map<string, Promise<AudioStream | undefined>>();
  const valid = (id: string) => { const link = ready.get(id); if (link && link.until <= Date.now()) ready.delete(id); return ready.get(id); };
  return {
    /** Looks the link up ahead of time, unless the track already plays without one. */
    prepare(track: Track) {
      const { id } = track;
      if (valid(id) || pending.has(id) || track.downloaded || track.sources.some(source => source.kind === 'local')) return;
      if (!online()) { diagnostics?.record('sources', 'lookahead.skipped', { trackId: id, reason: 'offline' }); return; }
      const task: Promise<AudioStream | undefined> = stored(id).catch(() => undefined).then(async copy => {
        if (copy) { diagnostics?.record('sources', 'lookahead.skipped', { trackId: id, reason: 'cached' }); return undefined; }
        const value = await resolve(track, undefined, 'lookahead');
        if (pending.get(id) === task) { ready.set(id, { value, until: linkLifetime(value.uri) }); if (ready.size > LIMIT) ready.delete(ready.keys().next().value!); }
        return value;
      }).finally(() => { if (pending.get(id) === task) pending.delete(id); });
      pending.set(id, task); task.catch(() => {});
    },
    async take(track: Track, signal?: AbortSignal, load?: Operation | string): Promise<Stored> {
      const log = typeof load === 'object' ? load : undefined, asked = log?.ms() ?? 0;
      const found = (from: 'cache' | 'offline' | 'network', provider = 'cache') => { if (log) { log.source = provider; log.record('ok', { source: provider, ms: log.ms() - asked, from, codec: null, bitrate: null, ...(from === 'network' ? { ahead: true } : {}) }); } };
      const copy = await stored(track.id); signal?.throwIfAborted(); if (copy) { found(track.downloaded ? 'offline' : 'cache', typeof copy === 'string' ? undefined : copy.provider); return copy; }
      const link = valid(track.id); ready.delete(track.id); if (link) { found('network', link.value.provider); return link.value; }
      const task = pending.get(track.id);
      if (task) { try { const value = await task; if (value) { found('network', value.provider); return value; } } catch { signal?.throwIfAborted(); } finally { ready.delete(track.id); } }
      return resolve(track, signal, load);
    },
    peek: (id: string) => { const link = valid(id); return link && { ...link.value, until: link.until }; },
    forget(id: string) { ready.delete(id); pending.delete(id); },
  };
}
