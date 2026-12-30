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
  const text = vi.fn().mockRejectedValueOnce(Error()).mockResolvedValueOnce('[[["merged"]]]').mockRejectedValueOnce(Error()).mockResolvedValueOnce(JSON.stringify({ translation: 'один\nдва' }));
  const tools = createLyricsTools({ text });
  for (let i = 0; i < 2; i++) expect(await tools.translate(lyrics, 'ru', '', new AbortController().signal)).toEqual(['один','','два']);
  expect(text).toHaveBeenCalledTimes(4);
  tools.correct(lyrics, 40, -.3);
  expect(tools.fit(lyrics).shift).toBe(-.3);
  expect(tools.fit({ ...lyrics, creditKey: 'other' }).shift).toBe(-.3);
  expect(tools.fit({ ...lyrics, trackId: 'other' }).shift).toBe(0);
  tools.clear();
  expect(tools.fit(lyrics).shift).toBe(0);
});
it('restores cached translations and offsets, expires offsets after thirty days and keeps translations', async () => {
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
    first.correct(lyrics, 40, .1);
    await first.translate(lyrics,'ru','google',new AbortController().signal);
    const second = createLyricsTools({text}, storage);
    expect(second.fit(lyrics).shift).toBe(.1);
    expect(await second.translate(lyrics,'ru','google',new AbortController().signal)).toEqual(['Доброй ночи']);
    expect(text).toHaveBeenCalledTimes(1);
    vi.setSystemTime(Date.now() + 31 * 86400000);
    expect(second.fit(lyrics).shift).toBe(0);
    expect(await createLyricsTools({text}, storage).translate(lyrics,'ru','google',new AbortController().signal)).toEqual(['Доброй ночи']);
    expect(text).toHaveBeenCalledTimes(1);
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

it('translates line by line with Yandex', async () => {
  const lyrics = toLyrics('track', { plain: 'Good night\n\nSee you' }, 'p')!;
  const text = vi.fn().mockResolvedValue(JSON.stringify({ code: 200, text: ['Доброй ночи', 'Увидимся'] }));
  expect(await createLyricsTools({ text }).translate(lyrics, 'ru', 'yandex', new AbortController().signal)).toEqual(['Доброй ночи', '', 'Увидимся']);
  expect(text.mock.calls[0]?.[2]).toMatchObject({ method: 'POST', body: 'text=Good+night&text=See+you' });
});
it('lets MyMemory detect the language when it is unknown', async () => {
  const lyrics = { ...toLyrics('track', { plain: 'Good night' }, 'p')!, language: 'und' };
  const text = vi.fn().mockResolvedValue(JSON.stringify({ responseStatus: 200, responseData: { translatedText: 'Доброй ночи' } }));
  await createLyricsTools({ text }).translate(lyrics, 'ru', 'mymemory', new AbortController().signal);
  expect(text.mock.calls[0]?.[0]).toContain('langpair=Autodetect%7Cru');
});

it('puts a translation method missing from a saved order at its default place', async () => {
  const { methodsInOrder } = await import('../../../../src/core/lyrics/lyrics-tools');
  expect(methodsInOrder('source,google,mymemory,lingva')).toEqual(['source', 'yandex', 'google', 'mymemory', 'lingva']);
  expect(methodsInOrder('google')[0]).toBe('google');
  expect(methodsInOrder('')).toEqual(['source', 'yandex', 'google', 'mymemory', 'lingva']);
});
