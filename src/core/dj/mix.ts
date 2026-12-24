/*
 * Beat-matched transitions. A profile holds what is known about a track's rhythm, key and
 * edges; planMix() finds where the end of one track and the start of another overlap best.
 * All times are seconds of the track itself; levels are relative to the track's own loudness.
 */
import type { LyricsLine } from '../types';

export interface Bars { first: number; full: readonly number[]; low: readonly number[]; vocal?: readonly number[] }
export interface TrackProfile {
  /** Audible part of the track. */
  start: number; end: number;
  /** Length of a beat; 0 when the track has no steady beat. */
  beat: number;
  tonic: number; minor: boolean;
  head: Bars; tail: Bars;
}
export interface Mix {
  /** Where the overlap starts in the outgoing and in the incoming track. */
  at: number; from: number;
  /** Length of the overlap and of one beat, in seconds of the outgoing track. */
  seconds: number; beat: number;
  /** How many seconds of the outgoing track pass per second of the incoming one. */
  ratio: number;
  cost: number;
}

const MAX_STRETCH = .045, MAX_CUT = 28, MAX_SKIP = 24, MIN_SECONDS = 7, MAX_SECONDS = 26;
const LENGTHS: readonly (readonly [bars: number, cost: number])[] = [[4, .25], [8, 0], [12, .1], [16, .15]];
/** Worse overlaps are left to the ordinary crossfade. */
export const MAX_COST = .3;
const MAX_CLASH = .6, MAX_CHOP = .9;

const mod = (value: number, by: number) => ((value % by) + by) % by;
/** Steps on the circle of fifths; relative major and minor are half a step apart. */
export function keyDistance(a: Pick<TrackProfile, 'tonic' | 'minor'>, b: Pick<TrackProfile, 'tonic' | 'minor'>): number {
  const place = (key: typeof a) => mod((key.tonic + (key.minor ? 3 : 0)) * 7, 12), steps = mod(place(a) - place(b), 12);
  return Math.min(steps, 12 - steps) + (a.minor === b.minor ? 0 : .5);
}
/** Tempo ratio with half and double time folded together: `fold` beats of b per beat of a. */
export function tempoRatio(a: TrackProfile, b: TrackProfile): { ratio: number; fold: number } {
  let best = { ratio: Infinity, fold: 1 };
  for (const fold of [.5, 1, 2]) { const ratio = a.beat / (b.beat * fold); if (Math.abs(Math.log(ratio)) < Math.abs(Math.log(best.ratio))) best = { ratio, fold }; }
  return best;
}
export function compatible(a: TrackProfile, b: TrackProfile): boolean {
  return a.beat > 0 && b.beat > 0 && Math.abs(tempoRatio(a, b).ratio - 1) <= MAX_STRETCH && keyDistance(a, b) <= 1;
}

const mean = (values: readonly number[]) => values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : 0;
/** Level at which a voice starts to matter, and the range up to a full one. */
const QUIET_VOICE = .12, VOICE_RANGE = .35;
const voice = (level: number) => Math.max(0, Math.min(1, (level - QUIET_VOICE) / VOICE_RANGE));
/** Without knowing where the voice is, only a short overlap at the very edges is safe. */
const EDGE_BARS = 8, EDGE_SECONDS = 6;
/** Without vocals in the profiles the result is an estimate for sorting candidates; `edges` keeps it to the edges of both tracks. */
export function planMix(a: TrackProfile, b: TrackProfile, edges = false): Mix | null {
  if (!compatible(a, b)) return null;
  const { ratio, fold } = tempoRatio(a, b), barA = a.beat * 4, barB = b.beat * 4, tail = a.tail, head = b.head;
  const sung = (bars: Bars, index: number) => voice(bars.vocal?.[index] ?? 0);
  let best: Mix | null = null;
  for (const [length, lengthCost] of LENGTHS) {
    const seconds = length * barA, half = length / 2;
    if (seconds < MIN_SECONDS || seconds > MAX_SECONDS || edges && length > EDGE_BARS) continue;
    const fadeOut: number[] = [], fadeIn: number[] = [];
    for (let k = 0; k < length; k++) { const x = (k + .5) / length; fadeOut.push(x < .5 ? 1 : Math.cos((x - .5) * Math.PI)); fadeIn.push(x < .5 ? Math.sin(x * Math.PI) : 1); }
    for (let i = 0; i + length <= tail.full.length; i++) {
      const at = tail.first + i * barA, cut = a.end - at - seconds;
      if (cut > (edges ? EDGE_SECONDS : MAX_CUT) || tail.vocal && !(tail.vocal[i]! >= 0)) continue;
      const before = Math.min(1, mean(tail.full.slice(Math.max(0, i - 4), i + 1)));
      const rest: number[] = []; for (let k = i + length; k < tail.full.length; k++) rest.push(sung(tail, k));
      const ending: number[] = []; for (let k = i + half; k < i + length; k++) ending.push(sung(tail, k));
      const chop = mean(ending) * 1.2 + mean(rest) * Math.min(1, Math.max(0, cut) / 8);
      if (chop > MAX_CHOP) continue;
      const faded = Math.max(0, .45 - mean(tail.full.slice(i, i + half))) * 2;
      for (let j = 0; j < head.full.length; j++) {
        const from = head.first + j * barB, skip = from - b.start;
        if (skip > (edges ? EDGE_SECONDS : MAX_SKIP)) break;
        const bar = (k: number) => j + Math.floor(k * fold);
        if (bar(length + 3) >= head.full.length || head.vocal && !(head.vocal[bar(length - 1)]! >= 0)) break;
        let clash = 0, hole = 0;
        const wanted = .75 * before;
        for (let k = 0; k < length; k++) {
          clash += Math.min(sung(tail, i + k) * fadeOut[k]!, sung(head, bar(k)) * fadeIn[k]!);
          hole += Math.max(0, wanted - Math.hypot(tail.full[i + k]! * fadeOut[k]!, head.full[bar(k)]! * fadeIn[k]!));
        }
        clash *= barA / 4;
        if (clash > MAX_CLASH) continue;
        const range = (values: readonly number[], start: number, end: number) => { const out: number[] = []; for (let k = start; k < end; k++) out.push(values[bar(k)]!); return mean(out); };
        hole = (hole + Math.max(0, wanted - range(head.full, length, length + 4))) / (length + 1) * 4;
        const bass = Math.max(0, .35 - range(head.low, half, length + 4)) * 2.5;
        const drop = .35 * Math.min(1.5, Math.max(0, range(head.low, half, half + 4) - range(head.low, 0, half)) * 2);
        const late = sung(head, Math.max(0, j - 1)) * (skip > 1 ? .8 : 0) + .02 * skip;
        const cost = 2.2 * clash + chop + late + hole + bass - drop + (j % 4 ? .25 : 0) + faded + .012 * cut + lengthCost;
        if (!best || cost < best.cost) best = { at, from: Math.max(0, from), seconds, beat: a.beat, ratio, cost };
      }
    }
  }
  return best;
}

/** Where the voice is according to timed lyrics: the sung share of every bar, on the scale of the analysed level. */
export function vocalsFromLyrics(lines: readonly LyricsLine[], bars: Bars, bar: number): number[] {
  const sung = lines.flatMap((line, index) => {
    if (!line.text.trim()) return [];
    const words = line.words, last = words?.at(-1), next = lines[index + 1]?.time ?? Infinity;
    // Without word timings a line lasts as long as it takes to say it, or until the next one.
    return [{ from: line.time, to: last ? last.end ?? last.time + .4 : Math.min(next, line.time + 1 + line.text.trim().split(/\s+/).length * .45) }];
  });
  return bars.full.map((_, index) => {
    const from = bars.first + index * bar, to = from + bar, share = sung.reduce((sum, item) => sum + Math.max(0, Math.min(to, item.to) - Math.max(from, item.from)), 0) / bar;
    return QUIET_VOICE + VOICE_RANGE * Math.min(1, share);
  });
}
