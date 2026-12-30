/** How the times of a text are laid on the track: `time * scale + shift`. */
export interface Fit { shift: number; scale: number }
/** A correction made by hand: at this time of the text the lines had to move by `shift` seconds. */
export type Correction = readonly [time: number, shift: number];
export const NO_FIT: Fit = { shift: 0, scale: 1 };
export const placed = (fit: Fit, time: number): number => time * fit.scale + fit.shift;
/** Corrections closer than this are the same one, made again. */
const APART = 20;
/** Too close to the start to tell the speed. */
const EARLY = 15;
/** Less than this is an inaccurate correction rather than another speed. */
const SAME_SPEED = .02;
const possible = (scale: number) => scale >= .5 && scale <= 2;

/**
 * One correction moves the whole text, or stretches it from the start when the track is known to run at
 * another speed. Two of them in different places give both the shift and the speed.
 */
export function fitOf(corrections: readonly Correction[], resped: boolean): Fit {
  const last = corrections.at(-1), other = corrections.at(-2);
  if (!last) return NO_FIT;
  const [time, shift] = last;
  if (other) {
    const slope = (shift - other[1]) / (time - other[0]);
    if ((resped || Math.abs(slope) >= SAME_SPEED) && possible(1 + slope)) return { shift: shift - slope * time, scale: 1 + slope };
  } else if (resped && time >= EARLY && possible(1 + shift / time)) return { shift: 0, scale: 1 + shift / time };
  return { shift, scale: 1 };
}
/** Adds a correction: it takes the place of one made nearby, and the farthest of the others stays. */
export function corrected(corrections: readonly Correction[], next: Correction): Correction[] {
  const distance = (item: Correction) => Math.abs(item[0] - next[0]);
  const other = corrections.filter(item => distance(item) >= APART).sort((a, b) => distance(b) - distance(a))[0];
  return other ? [other, next] : [next];
}
