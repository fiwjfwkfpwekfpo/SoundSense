import type { LyricsRegistry } from '../registries';
import type { Lyrics, LyricsLine } from '../types';
import { landing } from '../audio/cuts';
import type { Cuts } from '../audio/cuts';
import { placed } from './fit';
import type { Fit } from './fit';
import { heard } from './timing';
/** Seconds before the first line; shorter intros are left alone. */
export const INTRO = 3;
/** The music starts this long before the voice. */
const LEAD = 1, KEPT = 60;
/** The first line of a timed text that is heard in the track. */
export const firstLine = (lyrics: Lyrics | null, fit: Fit, cuts: Cuts): LyricsLine | undefined => lyrics && lyrics.synced !== false
  ? lyrics.lines.find((line, index) => /[\p{L}\p{N}]/u.test(line.text) && heard(lyrics.lines, index, fit, cuts)) : undefined;
interface Options { lyrics: Pick<LyricsRegistry, 'find' | 'onUpdate'>; enabled(): boolean; fit(lyrics: Lyrics): Fit; cuts(trackId: string): Cuts }
/** Where tracks start when their intros are skipped. */
export function createIntros({ lyrics, enabled, fit, cuts }: Options) {
  const texts = new Map<string, Lyrics | null>();
  function learn(id: string, value: Lyrics | null) { texts.delete(id); texts.set(id, value); if (texts.size > KEPT) texts.delete(texts.keys().next().value!); }
  lyrics.onUpdate((id, value) => { if (texts.has(id)) learn(id, value); });
  return {
    look(id: string) { void lyrics.find(id, undefined, { preload: true }).then(value => learn(id, value)).catch(() => undefined); },
    has: (id: string) => texts.has(id),
    /** Seconds of the original file; 0: from the beginning, undefined: not known (yet). */
    at(id: string): number | undefined {
      const text = enabled() ? texts.get(id) : undefined; if (text === undefined) return undefined;
      const line = text && firstLine(text, fit(text), cuts(id)), time = line ? landing(cuts(id), placed(fit(text), line.time)) : 0;
      return time >= INTRO ? time - LEAD : 0;
    },
  };
}
