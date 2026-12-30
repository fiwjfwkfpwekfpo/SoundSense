import { expect, it } from 'vitest';
import { exportName } from '../../../desktop/media/export-track.mjs';

it('keeps a file name within what file systems take', () => {
  expect(exportName({ artist: 'AC/DC', title: 'T.N.T.' })).toBe('AC_DC - T.N.T.');
  const name = exportName({ artist: 'Исполнитель', title: 'Очень длинное название 🎵 '.repeat(20) });
  expect(Buffer.byteLength(name)).toBeLessThanOrEqual(200); expect(name).not.toContain('\uFFFD'); expect(Buffer.from(name).toString()).toBe(name);
});
