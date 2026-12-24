import type { RepeatMode, Track } from '../types';
export function equalPower(progress: number): { from: number; to: number } {
  const p = Math.max(0, Math.min(1, Number.isFinite(progress) ? progress : 0));
  return { from: Math.cos(p * Math.PI / 2), to: Math.sin(p * Math.PI / 2) };
}
/** Each track fades over its own part of the overlap; with equal parts the sum keeps its power. */
export function overlapGains(elapsed: number, overlap: Overlap): { from: number; to: number } {
  return { from: equalPower((elapsed - overlap.duration + overlap.fadeOut) / overlap.fadeOut).from, to: equalPower(elapsed / overlap.fadeIn).to };
}
/** SoundCloud draws its waves on a compressed scale: the fourth power gives back the level. */
export const waveLevels = (samples: readonly number[]): readonly number[] => samples.map(value => value ** 4);
/** End is exclusive. All-silence waves use the full track rather than a zero span. */
export function audibleRange(samples: readonly number[], duration: number, threshold = .035): { start: number; end: number } {
  if (!samples.length || duration <= 0) return { start: 0, end: Math.max(0, duration) };
  const first = samples.findIndex(value => Number.isFinite(value) && value > threshold);
  if (first < 0) return { start: 0, end: duration };
  let last = samples.length - 1; while (last > first && !(samples[last]! > threshold)) last--;
  return { start: first / samples.length * duration, end: (last + 1) / samples.length * duration };
}
const bodyLevel = (samples: readonly number[]) => { const body = samples.filter(value => value > .035).sort((a, b) => a - b); return body[body.length >> 1] ?? 0; };
/** The audible part without a nearly silent ending or beginning; at most eight and two seconds are left out. */
export function playedRange(samples: readonly number[], duration: number): { start: number; end: number } {
  const whole = audibleRange(samples, duration), near = audibleRange(samples, duration, Math.max(.035, bodyLevel(samples) * .15));
  return { start: Math.min(near.start, whole.start + 2), end: Math.max(near.end, whole.end - 8) };
}
/** Between the first and the last second played at about the usual level: a quiet intro and a fade-out are outside. */
export function loudRange(samples: readonly number[], duration: number): { start: number; end: number } {
  const width = Math.max(1, Math.round(samples.length / duration)), left = width >> 1, sums = [0];
  for (const value of samples) sums.push(sums[sums.length - 1]! + value * value);
  const smooth = samples.map((_, index) => Math.sqrt((sums[Math.min(samples.length, index - left + width)]! - sums[Math.max(0, index - left)]!) / width));
  return audibleRange(smooth, duration, bodyLevel(samples) * .5);
}
export interface Overlap { duration: number; fadeOut: number; fadeIn: number }
export interface CrossfadePlan extends Overlap { fromStart: number; fromEnd: number; toStart: number }
const LONGEST = 12, QUIET = 5;
const clamp = (value: number, low: number, high: number) => Math.max(low, Math.min(high, value));
/**
 * The chosen seconds are how long two loud tracks overlap. A quiet intro or a fade-out makes the overlap up to five
 * seconds longer, so that one track is loud where the other is not, and is not faded once more.
 */
export function planCrossfade(options: { from: Track; to: Track; fromWave: readonly number[]; toWave: readonly number[]; seconds: number; manual?: boolean; repeat: RepeatMode; sameAlbumGapless: boolean }): CrossfadePlan | null {
  const { from, to } = options;
  if (options.manual || options.repeat === 'one' || from.id === to.id || options.seconds <= 0 || options.sameAlbumGapless && from.albumId && from.albumId === to.albumId) return null;
  const a = playedRange(options.fromWave, from.duration), b = playedRange(options.toWave, to.duration), room = Math.min(LONGEST, a.end - a.start, b.end - b.start);
  const seconds = Math.min(options.seconds, room), longest = Math.min(seconds + QUIET, room); if (!(seconds > 0)) return null;
  const loudEnd = loudRange(options.fromWave, from.duration).end, intro = Math.max(0, loudRange(options.toWave, to.duration).start - b.start);
  // An intro too long to hide is left alone: it plays after the ending as the musicians made it.
  const fromStart = clamp(loudEnd - (intro <= longest ? intro : 0), a.end - longest, a.end - seconds);
  const duration = Math.min(longest, audibleRange(options.fromWave, from.duration).end - fromStart);
  // A fade shorter than a second sounds like a cut.
  const fade = (free: number) => Math.min(duration, clamp(free, Math.max(1, seconds / 2), Math.max(1, seconds)));
  return { fromStart, fromEnd: fromStart + duration, toStart: b.start, duration, fadeOut: fade(duration - intro), fadeIn: fade(loudEnd - fromStart) };
}
/** What is left of the overlap at this position of the outgoing track, in seconds of real time. */
export function remainingOverlap(plan: Overlap & { fromEnd: number }, position: number, rate: number): Overlap {
  const duration = Math.min(plan.duration, plan.fromEnd - position) / rate;
  return { duration, fadeOut: Math.min(duration, plan.fadeOut / rate), fadeIn: Math.min(duration, plan.fadeIn / rate) };
}
