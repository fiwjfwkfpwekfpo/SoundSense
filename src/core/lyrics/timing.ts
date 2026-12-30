import type { Lyrics, LyricsLine } from '../types';
import { landing } from '../audio/cuts';
import type { Cuts } from '../audio/cuts';
import { placed } from './fit';
import type { Fit } from './fit';
/** Words with their trailing space (the sweep runs through it) and their share of the line by letters. */
export function words(text: string) {
  const parts = text.match(/\S+\s*/g) ?? [], total = Math.max(1, text.replace(/\s+/g, '').length);
  let offset = 0;
  return parts.map(part => { const share = part.trim().length / total, start = offset; offset += share; return { text: part, start, share }; });
}
/** When each word of a line is sung, in seconds from its start. */
export function timing(line: LyricsLine, next: { time: number } | undefined) {
  // Word timings from the source: each word fills exactly while it is sung.
  if (line.words?.length) return line.words.map((word, i, all) => { const end = word.end ?? all[i + 1]?.time ?? Math.min(word.time + .6, next?.time ?? Infinity); return { at: Math.max(0, word.time - line.time), span: Math.max(.06, end - word.time) }; });
  const parts = words(line.text), count = Math.max(1, parts.length);
  // Long instrumental gaps: sing the line at a natural pace instead of stretching it over the gap.
  const length = Math.max(.4, Math.min(next ? next.time - line.time : 4, count * .55 + 1.2) * .96);
  return parts.map(part => ({ at: part.start * length, span: Math.max(.06, part.share * length) }));
}
/** Whether anything of a line is still heard when parts of the track are cut out. */
export function heard(lines: Lyrics['lines'], index: number, fit: Fit, cuts: Cuts): boolean {
  const line = lines[index]!, start = placed(fit, line.time), left = landing(cuts, start); if (left === start) return true;
  const last = timing(line, lines[index + 1]).at(-1);
  return !!last && start + (last.at + last.span) * fit.scale > left + .3;
}
