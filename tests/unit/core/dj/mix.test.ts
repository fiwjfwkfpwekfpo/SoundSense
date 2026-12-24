import { describe, expect, it } from 'vitest';
import { compatible, keyDistance, MAX_COST, planMix, tempoRatio, vocalsFromLyrics, type TrackProfile } from '../../../../src/core/dj/mix';
const beat = 60 / 140;
function track(changes: Partial<TrackProfile> & { sungHead?: number; sungTail?: number } = {}): TrackProfile {
  const length = 32 * 4 * (changes.beat ?? beat), bar = (changes.beat ?? beat) * 4, fill = (value: number, count = 30) => Array.from({ length: count }, () => value);
  const { sungHead = 0, sungTail = 0, ...rest } = changes;
  return { start: 0, end: length + 30 * bar, beat, tonic: 0, minor: true, head: { first: 0, full: fill(1), low: fill(.8), vocal: fill(sungHead) }, tail: { first: length, full: fill(1), low: fill(.8), vocal: fill(sungTail) }, ...rest };
}
describe('beat-matched transitions', () => {
  it('measures keys on the circle of fifths', () => {
    expect(keyDistance({ tonic: 9, minor: true }, { tonic: 0, minor: false })).toBe(.5);
    expect(keyDistance({ tonic: 0, minor: false }, { tonic: 7, minor: false })).toBe(1);
    expect(keyDistance({ tonic: 0, minor: false }, { tonic: 6, minor: false })).toBe(6);
  });
  it('treats half and double time as the same tempo', () => {
    const slow = track({ beat: 60 / 70 });
    expect(tempoRatio(track(), slow)).toEqual({ ratio: 1, fold: .5 });
    expect(compatible(track(), slow)).toBe(true);
    expect(compatible(track(), track({ beat: 60 / 128 }))).toBe(false);
    expect(compatible(track(), track({ beat: 0 }))).toBe(false);
  });
  it('overlaps whole bars and ends inside the track', () => {
    const a = track(), b = track(), mix = planMix(a, b)!;
    expect(mix.cost).toBeLessThanOrEqual(MAX_COST);
    expect((mix.at - a.tail.first) / (4 * beat) % 1).toBeCloseTo(0, 5);
    expect(mix.seconds / (4 * beat) % 1).toBeCloseTo(0, 5);
    expect(mix.at + mix.seconds).toBeLessThanOrEqual(a.end + .01);
    expect(mix.ratio).toBe(1);
  });
  it('keeps two voices apart', () => {
    const mix = planMix(track({ sungTail: .8 }), track({ sungHead: .8 }));
    expect(mix === null || mix.cost > MAX_COST).toBe(true);
  });
  it('without knowing the voice stays at the edges', () => {
    const a = track(), mix = planMix(a, track(), true)!;
    expect(mix.seconds).toBeLessThanOrEqual(8 * 4 * beat + .01); expect(a.end - mix.at - mix.seconds).toBeLessThanOrEqual(6); expect(mix.from).toBeLessThanOrEqual(6);
  });
  it('reads the voice from timed lyrics', () => {
    const levels = vocalsFromLyrics([{ time: 2, text: 'one two three four' }, { time: 4, text: '' }, { time: 6, text: 'la', words: [{ time: 6, end: 7, text: 'la' }] }], { first: 0, full: [1, 1, 1, 1], low: [1, 1, 1, 1] }, 2);
    expect(levels[0]).toBeCloseTo(.12); expect(levels[1]).toBeCloseTo(.47); expect(levels[2]).toBeCloseTo(.12); expect(levels[3]).toBeCloseTo(.295);
  });
});
