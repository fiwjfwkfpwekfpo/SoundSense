import { describe, expect, it } from 'vitest';
import { engineCuts, firstSecond, FOREVER, joints, landing, lastSecond, normalizeCuts, originalTime, playedLength, playedSamples, shownTime, touchesCut } from '../../../../src/core/audio/cuts';

describe('cuts', () => {
  const cuts = normalizeCuts([[40, 60], [0, 10], [55, 65], [90, 120]], 100);
  it('sorts, joins and keeps cuts inside the track', () => {
    expect(cuts).toEqual([[0, 10], [40, 65], [90, 100]]);
    expect(normalizeCuts([[0, 100]], 100)).toEqual([]);
    expect(normalizeCuts([[5, 5.01], ['a', 3], null, [9, 4]], 100)).toEqual([]);
    expect(normalizeCuts('x')).toEqual([]);
  });
  it('counts only what is played', () => {
    expect(playedLength(cuts, 100)).toBe(55);
    expect([firstSecond(cuts), lastSecond(cuts, 100), lastSecond([[0, 10]], 100)]).toEqual([10, 90, 100]);
    expect([5, 10, 39, 40, 64, 65].map(at => landing(cuts, at))).toEqual([10, 10, 39, 65, 65, 65]);
  });
  it('translates the clock both ways', () => {
    for (const [original, shown] of [[10, 0], [39, 29], [65, 30], [89, 54]] as const) { expect(shownTime(cuts, original)).toBe(shown); expect(originalTime(cuts, shown)).toBe(original); }
    expect(joints(cuts, 100)).toEqual([0, 30 / 55, 1]); expect(joints([], 100)).toEqual([]);
    expect(shownTime(cuts, 50)).toBe(30); expect(shownTime(cuts, 100)).toBe(55);
  });
  it('drops the cut part of the waveform and marks the end for engines', () => {
    expect(playedSamples([0, 1, 2, 3, 4, 5, 6, 7, 8, 9], cuts, 100)).toEqual([1, 2, 3, 6, 7, 8]);
    expect(engineCuts(cuts, 100)).toEqual([[0, 10], [40, 65], [90, FOREVER]]);
    expect([touchesCut(cuts, 20, 40), touchesCut(cuts, 20, 41), touchesCut(cuts, 92, 95)]).toEqual([false, true, true]);
  });
});
