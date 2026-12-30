import { expect, it } from 'vitest';
import { corrected, fitOf, NO_FIT, placed } from '../../../../src/core/lyrics/fit';
import { registerLyrics } from '../../../../src/core/lyrics/lyrics';
import { createExtensions } from '../../../../src/core/runtime';
import { createLyricsTools } from '../../../../src/core/lyrics/lyrics-tools';
import type { Lyrics, Track } from '../../../../src/core/types';

it('moves an ordinary track as a whole and stretches a sped up one from the start', () => {
  expect(fitOf([], true)).toEqual(NO_FIT); expect(fitOf([[63, -6.2]], false)).toEqual({ shift: -6.2, scale: 1 });
  const fit = fitOf([[63, -6.2]], true); expect(placed(fit, 0)).toBe(0); expect(placed(fit, 63)).toBeCloseTo(56.8); expect(placed(fit, 103.4)).toBeCloseTo(93.2, 1);
  // The first seconds say nothing about the speed.
  expect(fitOf([[4, -.4]], true)).toEqual({ shift: -.4, scale: 1 });
});
it('finds both the shift and the speed from corrections in two places', () => {
  const edits = corrected(corrected([], [10, 1]), [110, -9]), fit = fitOf(edits, false);
  expect(fit.scale).toBeCloseTo(.9); expect(placed(fit, 10)).toBeCloseTo(11); expect(placed(fit, 110)).toBeCloseTo(101);
  // Small differences are a hand that slipped: the latest correction moves everything.
  expect(fitOf(corrected([[10, -.6]], [90, -.8]), false)).toEqual({ shift: -.8, scale: 1 });
  expect(corrected(edits, [115, -9.5])).toEqual([[10, 1], [115, -9.5]]); expect(corrected(edits, [60, -4])).toHaveLength(2);
});
const track = (title: string) => ({ id: '1', title, artist: { id: 'a', name: 'whyspurky' }, duration: 109.087, sources: [{ kind: 'sc', externalId: '1' }] }) as unknown as Track;
it('forgets the single number of earlier versions only where the speed differs', () => {
  const storage = { getItem: (key: string) => key === 'ss_lyrics_tools_v1' ? JSON.stringify({ '["1"]': { offset: -6.2, at: Date.now() } }) : null, setItem() {}, removeItem() {} }, lyrics = { trackId: '1', lines: [], creditKey: 'p' } as unknown as Lyrics;
  const fit = (title: string) => createLyricsTools({ text: async () => '' }, storage, undefined, () => title).fit(lyrics);
  expect(fit('Song')).toEqual({ shift: -6.2, scale: 1 }); expect(fit('Song (speed up)')).toEqual(NO_FIT);
});
it('takes the times of the original when a sped up upload carries them unchanged', async () => {
  const syncedLyrics = '[00:03.76]Эй, baby, эй\n[01:03.90]Позадыхались два нарочно близких\n[01:54.52]Мне похуй\n[01:59.10]';
  const entry = (duration: number) => ({ trackName: 'b@by', artistName: 'whyspurky', duration, syncedLyrics }), extensions = createExtensions(), song = track('whyspurky - b@by(speed Up)');
  registerLyrics(extensions, { getTrack: () => song }, { text: async (url: string) => JSON.stringify(url.startsWith('https://lrclib.net/api/get') ? entry(110) : url.startsWith('https://lrclib.net') ? [entry(110), entry(121)] : {}) }, undefined, undefined, undefined, async () => [{ ...track('whyspurky, glb - b@by'), duration: 121.913 }, { ...track('b@by (Speed Up)'), duration: 121.5 }]);
  const lines = (await extensions.lyrics.list().find(provider => provider.id === 'lrclib')!.find('1'))!.lines;
  expect(lines[1]!.time).toBeCloseTo(63.9 * 109.087 / 121.913, 2); expect(lines[2]!.time).toBeLessThan(103);
});
