import { expect, it, vi } from 'vitest';
import { batchLines, createLyricsTools } from '../../../../src/core/lyrics/lyrics-tools';
import { toLyrics } from '../../../../src/core/lyrics/lyrics';

it('splits only at line boundaries within each request limit', () => {
  expect(batchLines(['a', 'bc', 'ки'], 4)).toEqual([['a','bc'], ['ки']]);
  expect(batchLines(['ab','cd','ef'], 2)).toEqual([['ab'], ['cd'], ['ef']]);
  expect(() => batchLines(['abc'], 2)).toThrow();
});
it('falls back after misaligned lines and caches the aligned result', async () => {
  const lyrics = toLyrics('track', { plain: 'one\n\ntwo' }, 'p')!;
  const text = vi.fn().mockResolvedValueOnce('[[["merged"]]]').mockRejectedValueOnce(Error()).mockResolvedValueOnce(JSON.stringify({ translation: 'один\nдва' }));
  const tools = createLyricsTools({ text });
  for (let i = 0; i < 2; i++) expect(await tools.translate(lyrics, 'ru', '', new AbortController().signal)).toEqual(['один','','два']);
  expect(text).toHaveBeenCalledTimes(3);
  tools.setOffset(lyrics, -.3);
  expect(tools.offset(lyrics)).toBe(-.3);
  expect(tools.offset({ ...lyrics, creditKey: 'other' })).toBe(0);
  tools.clear();
  expect(tools.offset(lyrics)).toBe(0);
});
it('restores cached translations and offsets and expires them after thirty days', async () => {
  const values = new Map<string,string>();
  const storage = {
    getItem: (key:string) => values.get(key) ?? null,
    setItem: (key:string,value:string) => values.set(key,value),
    removeItem: (key:string) => values.delete(key),
  };
  const lyrics = toLyrics('track', { plain: 'Good night' }, 'p')!;
  const text = vi.fn().mockResolvedValue('[[["Доброй ночи"]]]');
  vi.useFakeTimers();
  try {
    const first = createLyricsTools({text}, storage);
    first.setOffset(lyrics, 0.1);
    await first.translate(lyrics,'ru','google',new AbortController().signal);
    const second = createLyricsTools({text}, storage);
    expect(second.offset(lyrics)).toBe(.1);
    expect(await second.translate(lyrics,'ru','google',new AbortController().signal)).toEqual(['Доброй ночи']);
    expect(text).toHaveBeenCalledTimes(1);
    vi.setSystemTime(Date.now() + 31 * 86400000);
    expect(second.offset(lyrics)).toBe(0);
    await second.translate(lyrics,'ru','google',new AbortController().signal);
    expect(text).toHaveBeenCalledTimes(2);
  } finally { vi.useRealTimers(); }
});

it('honours a new provider order for a previously translated track', async () => {
  const lyrics = toLyrics('track', { plain: 'Good night' }, 'p')!;
  const text = vi.fn().mockResolvedValueOnce('[[["Доброй ночи"]]]')
    .mockResolvedValueOnce(JSON.stringify({ responseStatus: 200, responseData: { translatedText: 'Спокойной ночи' } }));
  const tools = createLyricsTools({ text });
  const signal = new AbortController().signal;
  await tools.translate(lyrics, 'ru', 'google', signal);
  expect(await tools.translate(lyrics, 'ru', 'mymemory', signal)).toEqual(['Спокойной ночи']);
  expect(text.mock.calls[1]?.[0]).toContain('api.mymemory.translated.net');
});
