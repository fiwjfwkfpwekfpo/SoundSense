import { describe, expect, it } from 'vitest';
import { playedRange } from '../../../../src/core/audio/crossfade';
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
