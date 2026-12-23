import { describe, expect, it } from 'vitest';
import { registerLyrics } from '../../../../src/core/lyrics/lyrics';
import { parseLyricsfile } from '../../../../src/core/lyrics/lyricsfile';
import { createExtensions } from '../../../../src/core/runtime';
import type { Track } from '../../../../src/core/types';

const FLAT = `version: '1.0'
metadata:
  title: Song
  duration_ms: 100000
lines:
- text: 'It''s a "test"'
  start_ms: 1000
  end_ms: 3000
  words:
  - text: 'It''s '
    start_ms: 1000
  - text: 'a '
    start_ms: 1500
    end_ms: 1700
  - text: '"test"'
    start_ms: 2000
- text: a long line that goes on
    and on
  start_ms: 4000
`;
const INDENTED = `lines:
  - text: "one\\ttwo"
    words:
      - text: "one "
        start_ms: 500
      - text: two
        start_ms: 900
  - text: no words
    words: []
    start_ms: 2000
plain: |-
  - text: not a line
`;

describe('Lyricsfile', () => {
  it('reads lines and words', () => {
    expect(parseLyricsfile(FLAT)).toEqual([
      { time: 1, text: 'It\'s a "test"', words: [{ time: 1, text: 'It\'s ' }, { time: 1.5, end: 1.7, text: 'a ' }, { time: 2, end: 3, text: '"test"' }] },
      { time: 4, text: 'a long line that goes on and on' },
    ]);
  });
  it('reads indented lists and takes a missing line time from the first word', () => {
    expect(parseLyricsfile(INDENTED)).toEqual([
      { time: 0.5, text: 'one\ttwo', words: [{ time: 0.5, text: 'one ' }, { time: 0.9, text: 'two' }] },
      { time: 2, text: 'no words' },
    ]);
  });
  it('gives nothing for a broken file', () => { expect(parseLyricsfile('')).toEqual([]); expect(parseLyricsfile('lines:\n- text: x\n')).toEqual([]); });
});

describe('LRCLIB word timings', () => {
  const track = { id: '1', title: 'Song', artist: { id: 'a', name: 'Artist' }, duration: 100, sources: [{ kind: 'spotify', externalId: '1' }] } as unknown as Track;
  const record = (duration: number, words: boolean, text = 'line') => ({ trackName: 'Song', artistName: 'Artist', duration, syncedLyrics: `[00:01.00]${text}`, hasWordSync: words, lyricsfile: words ? `lines:\n- text: ${text} two\n  start_ms: 1000\n  words:\n  - text: '${text} '\n    start_ms: 1000\n  - text: two\n    start_ms: 1500\n` : 'lines:\n' });
  const find = (exact: object, search: () => Promise<string>) => {
    const extensions = createExtensions();
    registerLyrics(extensions, { getTrack: () => track }, { text: async (url: string) => url.startsWith('https://lrclib.net/api/get') ? JSON.stringify(exact) : search() });
    return extensions.lyrics.list().find(provider => provider.id === 'lrclib')!.find('1');
  };
  it('uses the words of the exact record', async () => {
    const found = await find(record(100, true), async () => '[]'); expect(found?.words).toBe(true); expect(found?.lines[0]?.words).toHaveLength(2);
  });
  it('prefers another upload with words only when it is as long', async () => {
    expect((await find(record(100, false), async () => JSON.stringify([record(101, true, 'near')])))?.lines[0]?.text).toBe('near two');
    expect((await find(record(100, false), async () => JSON.stringify([record(106, true, 'far')])))?.lines[0]?.text).toBe('line');
  });
  it('keeps the exact record when the search fails or hangs', async () => {
    expect((await find(record(100, false), async () => { throw new Error('offline'); }))?.synced).toBe(true);
    expect((await find(record(100, false), () => new Promise(() => {})))?.synced).toBe(true);
  });
});
