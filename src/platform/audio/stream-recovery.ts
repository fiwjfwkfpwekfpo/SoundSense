import type Hls from 'hls.js';
import type { PlaybackFailureReason } from '../../core/types';

type Player = Pick<Hls, 'on' | 'off' | 'startLoad' | 'recoverMediaError'>;
type Media = Pick<HTMLMediaElement, 'readyState' | 'paused' | 'addEventListener' | 'removeEventListener'>;
const FIRST_MS = 3000, LONGEST_MS = 30_000;

/**
 * hls.js stops loading for good after a fatal error, and the element only falls silent once the
 * loaded part has played. Loading is tried again meanwhile; if it does not come back in time,
 * `fail` lets the player ask for a fresh link.
 */
export function recoverStream(kind: Pick<typeof Hls, 'Events' | 'ErrorTypes'>, player: Player, media: Media, fail: (reason: PlaybackFailureReason) => void): () => void {
  const { Events, ErrorTypes } = kind;
  let broken = false, decoderReset = false, wait = FIRST_MS, timer: ReturnType<typeof setTimeout> | undefined;
  const load = () => { clearTimeout(timer); if (broken) player.startLoad(); };
  function stop() {
    clearTimeout(timer); broken = false;
    player.off(Events.ERROR, failed); player.off(Events.FRAG_LOADED, loaded); media.removeEventListener('waiting', ranOut);
    if (typeof window !== 'undefined') window.removeEventListener('online', load);
  }
  function give(reason: PlaybackFailureReason) { stop(); fail(reason); }
  function ranOut() { if (broken && !media.paused) give('network'); }
  function loaded() { clearTimeout(timer); broken = false; wait = FIRST_MS; }
  const failed: Parameters<typeof player.on<typeof Events.ERROR>>[1] = (_, error) => {
    // Before the first data the engine itself reports that the track cannot be loaded.
    if (!error.fatal || media.readyState < 1) return;
    if (error.type === ErrorTypes.MEDIA_ERROR) { if (decoderReset) give('decoder'); else { decoderReset = true; player.recoverMediaError(); } return; }
    broken = true;
    if (media.readyState < 3 && !media.paused) { give('network'); return; }
    clearTimeout(timer); timer = setTimeout(load, wait); wait = Math.min(LONGEST_MS, wait * 2);
  };
  player.on(Events.ERROR, failed); player.on(Events.FRAG_LOADED, loaded); media.addEventListener('waiting', ranOut);
  if (typeof window !== 'undefined') window.addEventListener('online', load);
  return stop;
}
