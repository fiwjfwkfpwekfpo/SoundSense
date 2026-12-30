import { describe, expect, it } from 'vitest';
import { loudRange, overlapGains, planCrossfade, playedRange, remainingOverlap, waveLevels, wavePart } from '../../../../src/core/audio/crossfade';
import type { Track } from '../../../../src/core/types';
describe('crossfade edges', () => {
  const body = Array.from({ length: 1000 }, () => .8);
  it('keeps a track that starts and ends loud', () => expect(playedRange(body, 100)).toEqual({ start: 0, end: 100 }));
  it('leaves out a nearly silent ending and beginning, within limits', () => {
    const quiet = (head: number, tail: number) => body.map((value, index) => index < head * 10 || index >= 1000 - tail * 10 ? .05 : value);
    expect(playedRange(quiet(1, 3), 100)).toEqual({ start: 1, end: 97 });
    expect(playedRange(quiet(10, 20), 100)).toEqual({ start: 2, end: 92 });
  });
  it('keeps a quiet but audible ending', () => expect(playedRange(body.map((value, index) => index < 900 ? value : .2), 100).end).toBe(100));
});
describe('crossfade plan', () => {
  /** 200 s in 1000 points; every part is [seconds, level]. The same cases are in CrossfadeTest.java. */
  const wave = (...parts: [number, number][]) => parts.flatMap(([seconds, level]) => Array.from({ length: seconds * 5 }, () => level));
  const loud = wave([200, .8]), faded = wave([190, .8], [3, .5], [3, .3], [4, .1]), intro = wave([4, .2], [196, .8]), longIntro = wave([30, .2], [170, .8]);
  const track = (id: string) => ({ id, duration: 200 }) as Track;
  const plan = (fromWave: readonly number[], toWave: readonly number[], seconds: number) => planCrossfade({ from: track('a'), to: track('b'), fromWave, toWave, seconds, repeat: 'off', sameAlbumGapless: true })!;
  const rounded = (value: object) => Object.values(value).map(item => Math.round(item * 100) / 100);
  it('overlaps two loud tracks for exactly the chosen time', () => {
    for (const seconds of [1, 3, 6, 12]) expect(plan(loud, loud, seconds)).toEqual({ fromStart: 200 - seconds, fromEnd: 200, toStart: 0, duration: seconds, fadeOut: seconds, fadeIn: seconds });
    expect(plan([], [], 3)).toMatchObject({ fromStart: 197, duration: 3, fadeOut: 3, fadeIn: 3 });
  });
  it('starts the next track where a fade-out begins and lets the fade-out ring', () => expect(rounded(plan(faded, loud, 3))).toEqual([193, 200, 0, 7, 3, 1.5]));
  it('hides a quiet intro under the loud ending', () => expect(rounded(plan(loud, intro, 3))).toEqual([196.4, 200, 0, 3.6, 1.5, 3]));
  it('leaves a long intro after the ending', () => expect(rounded(plan(loud, longIntro, 3))).toEqual([197, 200, 0, 3, 1.5, 3]));
  it('never gets longer than twelve seconds or shorter than chosen', () => {
    for (const from of [loud, faded]) for (const to of [loud, intro, longIntro]) for (const seconds of [1, 3, 6, 12]) {
      const value = plan(from, to, seconds);
      expect(value.duration).toBeGreaterThanOrEqual(seconds); expect(value.duration).toBeLessThanOrEqual(12); expect(value.fromEnd).toBeLessThanOrEqual(200);
      expect(Math.max(value.fadeOut, value.fadeIn)).toBeLessThanOrEqual(value.duration);
    }
  });
  it('finds the loud part', () => expect(loudRange(faded, 200)).toMatchObject({ start: 0, end: expect.closeTo(193, 0) }));
  it('reads the compressed scale of SoundCloud waves', () => expect(waveLevels([0, .5, 1])).toEqual([0, .0625, 1]));
  it('keeps power with equal fades and full level outside them', () => {
    const equal = { duration: 3, fadeOut: 3, fadeIn: 3 }, late = { duration: 8, fadeOut: 2, fadeIn: 1 };
    for (let at = 0; at <= 3; at += .1) { const gain = overlapGains(at, equal); expect(gain.from ** 2 + gain.to ** 2).toBeCloseTo(1, 10); }
    expect(overlapGains(5, late)).toEqual({ from: 1, to: 1 }); expect(overlapGains(8, late).from).toBeCloseTo(0, 10); expect(overlapGains(0, late)).toEqual({ from: 1, to: 0 });
  });
  it('shortens a plan reached late and follows the speed', () => {
    const value = plan(faded, loud, 3);
    expect(remainingOverlap(value, 193, 2)).toEqual({ duration: 3.5, fadeOut: 1.5, fadeIn: .75 });
    expect(remainingOverlap(value, 199, 1)).toEqual({ duration: 1, fadeOut: 1, fadeIn: 1 });
  });
  it('looks through a wave once, however often a plan is asked for', () => {
    let reads = 0; const counted = new Proxy([...faded], { get: (wave, key, self) => { if (typeof key === 'string' && /^\d+$/.test(key)) reads++; return Reflect.get(wave, key, self); } });
    const first = plan(counted, loud, 3), before = reads; expect(before).toBeGreaterThan(0);
    for (let tick = 0; tick < 100; tick++) expect(plan(counted, loud, 3)).toEqual(first);
    expect(reads).toBe(before); expect(plan(counted, loud, 6)).toEqual(plan(faded, loud, 6)); expect(reads).toBe(before);
    expect(wavePart(counted, 0, 200, 200)).toBe(counted); expect(wavePart(counted, 0, 100, 200)).toBe(wavePart(counted, 0, 100, 200)); expect(wavePart(faded, 100, 200, 200)).toHaveLength(faded.length / 2);
  });
});
