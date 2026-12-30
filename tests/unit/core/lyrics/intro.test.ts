import { expect, it } from 'vitest';
import { createIntros } from '../../../../src/core/lyrics/intro';
import { heard } from '../../../../src/core/lyrics/timing';
import { NO_FIT } from '../../../../src/core/lyrics/fit';
import type { Cuts } from '../../../../src/core/audio/cuts';
import type { Lyrics } from '../../../../src/core/types';

const text = (...times: number[]) => ({ trackId: 'a', language: 'en', creditKey: '', lines: times.map(time => ({ time, text: 'one two three four five six' })) }) as Lyrics;
it('hides only lines that are not heard at all', () => {
  const { lines } = text(10, 14, 18, 22), cuts: Cuts = [[13, 20]];
  expect(lines.map((_, index) => heard(lines, index, NO_FIT, cuts))).toEqual([true, false, true, true]);
  expect(lines.map((_, index) => heard(lines, index, { shift: 6, scale: 1 }, cuts))).toEqual([false, true, true, true]);
});
it('finds where a track starts without its intro', async () => {
  let enabled = true, cuts: Cuts = [], value: Lyrics | null = text(20, 24);
  const intros = createIntros({ lyrics: { find: async () => value, onUpdate: () => () => {} }, enabled: () => enabled, fit: () => ({ shift: .5, scale: 1 }), cuts: () => cuts });
  expect(intros.at('a')).toBeUndefined(); intros.look('a'); await Promise.resolve(); await Promise.resolve(); expect(intros.at('a')).toBe(19.5);
  cuts = [[0, 24.4]]; expect(intros.at('a')).toBe(23.5); cuts = []; enabled = false; expect(intros.at('a')).toBeUndefined(); enabled = true;
  value = text(2); intros.look('b'); await Promise.resolve(); await Promise.resolve(); expect(intros.at('b')).toBe(0);
  value = { ...text(20), synced: false }; intros.look('c'); await Promise.resolve(); await Promise.resolve(); expect(intros.at('c')).toBe(0);
});
