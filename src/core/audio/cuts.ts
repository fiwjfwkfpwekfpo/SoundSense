/**
 * Parts of a track the listener cut out, in seconds of the original file. The file is never
 * changed: engines jump over the cuts, and playback, lyrics and beats keep the original time.
 * Only what is shown (clock, length, waveform) is counted without them.
 */
export type Cuts = readonly (readonly [from: number, to: number])[];
export const NO_CUTS: Cuts = [];
/** Shorter gaps and leftovers are not worth a jump. */
const SHORTEST = .05, LIMIT = 100;
/** Engines get this instead of the length: a file can be a little longer than its catalogue entry. */
export const FOREVER = 1e6;

/** Sorted, inside the track and without overlaps; empty when nothing (or everything) would be left out. */
export function normalizeCuts(input: unknown, duration = Infinity): Cuts {
  if (!Array.isArray(input)) return NO_CUTS;
  const valid = input.filter((cut): cut is [number, number] => Array.isArray(cut) && Number.isFinite(cut[0]) && Number.isFinite(cut[1]))
    .map(([from, to]) => [Math.max(0, from), Math.min(duration, to)] as [number, number]).filter(([from, to]) => to - from >= SHORTEST).sort((a, b) => a[0] - b[0]);
  const result: [number, number][] = [];
  for (const [from, to] of valid) {
    const last = result.at(-1), start = !last && from < SHORTEST ? 0 : from, end = duration - to < SHORTEST ? duration : to;
    if (last && start - last[1] < SHORTEST) last[1] = Math.max(last[1], end); else result.push([start, end]);
  }
  return result.length && result.length <= LIMIT && playedLength(result, duration) > 0 ? result.map(([from, to]) => [Math.round(from * 1000) / 1000, Math.round(to * 1000) / 1000] as const) : NO_CUTS;
}
/** Seconds that are left to play. */
export const playedLength = (cuts: Cuts, duration: number): number => cuts.reduce((left, [from, to]) => left - Math.max(0, Math.min(to, duration) - from), duration);
/** Where playback really is when it is sent to `position`: a cut is left at its end. */
export const landing = (cuts: Cuts, position: number): number => cuts.find(([from, to]) => position >= from && position < to)?.[1] ?? position;
export const firstSecond = (cuts: Cuts): number => landing(cuts, 0);
export const lastSecond = (cuts: Cuts, duration: number): number => { const last = cuts.at(-1); return last && last[1] >= duration - SHORTEST ? last[0] : duration; };
/** Original time → time on the clock. */
export const shownTime = (cuts: Cuts, position: number): number => cuts.reduce((time, [from, to]) => time - Math.max(0, Math.min(to, position) - from), position);
/** Time on the clock → original time. */
export function originalTime(cuts: Cuts, shown: number): number {
  let position = shown;
  for (const [from, to] of cuts) if (from <= position) position += to - from;
  return position;
}
/** Where something is missing, as shares of the shown length. */
export function joints(cuts: Cuts, duration: number): readonly number[] {
  const length = playedLength(cuts, duration);
  return length > 0 ? cuts.map(([from]) => Math.min(1, shownTime(cuts, from) / length)) : [];
}
export const touchesCut = (cuts: Cuts, from: number, to: number): boolean => cuts.some(cut => cut[0] < to && cut[1] > from);
/** The waveform without the cut parts. */
export function playedSamples(samples: readonly number[], cuts: Cuts, duration: number): readonly number[] {
  if (!cuts.length || !samples.length || !(duration > 0)) return samples;
  return samples.filter((_, index) => { const time = (index + .5) / samples.length * duration; return !cuts.some(([from, to]) => time >= from && time < to); });
}
export const engineCuts = (cuts: Cuts, duration: number): Cuts => cuts.map(([from, to]) => [from, to >= duration - SHORTEST ? FOREVER : to] as const);
