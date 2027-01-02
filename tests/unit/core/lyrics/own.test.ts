import { sha256 } from '@noble/hashes/sha256';
import { describe, expect, it, vi } from 'vitest';
import { createOwnLyrics, parseDraft, stampOf, timeLine, toLrc } from '../../../../src/core/lyrics/own';
import { findNonce } from '../../../../src/core/lyrics/proof';
import { publishLyrics } from '../../../../src/core/lyrics/publish';
import { createExtensions } from '../../../../src/core/runtime';
import type { HttpOptions } from '../../../../src/core/system/http';

const memory = () => { const values = new Map<string, string>(); return { getItem: (key: string) => values.get(key) ?? null, setItem(key: string, value: string) { values.set(key, value); } }; };
describe('lyrics timed by the listener', () => {
  it('reads LRC, plain text and a mix of both', () => {
    expect(parseDraft('[ti:Song]\n[00:10.93] One\n\n Two \n[01:02.5]Three')).toEqual([{ time: 10.93, text: 'One' }, { text: 'Two' }, { time: 62.5, text: 'Three' }]);
    expect(parseDraft('[00:10.00][00:30.00]Chorus\n[00:20.00]Verse').map(line => line.time)).toEqual([10, 20, 30]);
  });
  it('writes the times the way it reads them', () => {
    expect(stampOf(59.996)).toBe('01:00.00');
    const text = '[00:10.93] One\nTwo\n[01:02.50] Three'; expect(toLrc(parseDraft(text))).toBe(text);
  });
  it('keeps the word timings of the lines that stay as they were', () => {
    const line = { time: 10, text: 'One two', words: [{ time: 10, text: 'One ' }, { time: 10.5, end: 11, text: 'two' }] };
    expect(parseDraft(`${toLrc([line])}\nMore`, [line])[0]).toBe(line);
    expect(parseDraft('[00:10.00] One three', [line])[0]).not.toHaveProperty('words');
    expect(timeLine(line, 12).words).toEqual([{ time: 12, text: 'One ' }, { time: 12.5, end: 13, text: 'two' }]);
  });
  it('puts a saved text before the services and keeps a draft out of the player', async () => {
    const storage = memory(), extensions = createExtensions(), shown = vi.fn();
    const own = createOwnLyrics(storage, id => void extensions.lyrics.refresh(id)); extensions.lyrics.own = own.get; extensions.lyrics.onUpdate(shown);
    extensions.lyrics.register({ id: 'service', titleKey: '', find: async trackId => ({ trackId, language: 'en', creditKey: '', synced: false, lines: [{ time: 0, text: 'Found' }] }) });
    own.keepDraft('1', [{ text: 'Mine' }]); expect((await extensions.lyrics.find('1'))?.lines[0]!.text).toBe('Found');
    own.save('1', [{ time: 4, text: 'Second' }, { time: 1, text: 'Mine' }]); expect((await extensions.lyrics.find('1'))?.lines.map(line => line.text)).toEqual(['Mine', 'Second']); expect(own.draft('1')).toBeUndefined();
    expect(createOwnLyrics(storage, () => {}).get('1')?.synced).toBe(true);
    own.shelve('1'); expect(own.get('1')).toBeUndefined(); expect(own.draft('1')).toHaveLength(2);
    own.remove('1'); expect(own.ids()).toEqual([]);
    await vi.waitFor(() => expect(shown.mock.lastCall?.[1]?.lines[0].text).toBe('Found'));
  });
});
describe('publishing to LRCLIB', () => {
  const hash = (text: string) => Array.from(sha256(new TextEncoder().encode(text)), byte => byte.toString(16).padStart(2, '0')).join('');
  it('finds the first number whose hash is under the target', () => {
    const prefix = 'kL4n6faOuJj40wAoRphNCs2El1fjilKV', target = `000F${'F'.repeat(60)}`;
    const nonce = findNonce(prefix, target, 0, 1, 200_000)!;
    expect(hash(`${prefix}${nonce}`) <= target.toLowerCase()).toBe(true);
    for (let n = 0; n < nonce; n++) if (hash(`${prefix}${n}`) <= target.toLowerCase()) throw new Error(`Missed ${n}`);
    expect(findNonce(prefix, '0'.repeat(64), 999_990, 1, 50)).toBeUndefined();
  });
  it('sends the text with the answer to the challenge', async () => {
    const sent: { url: string; options?: HttpOptions }[] = [];
    await publishLyrics({ async text(url, _signal, options) { sent.push({ url, options }); return url.endsWith('challenge') ? '{"prefix":"abc","target":"FF"}' : ''; } }, async () => 42, { title: 'Song', artist: 'Artist', album: 'Album', duration: 100.5 }, [{ time: 62.5, text: 'Two' }, { time: 1, text: 'One' }]);
    expect(sent[1]!.options!.headers!['X-Publish-Token']).toBe('abc:42');
    expect(JSON.parse(sent[1]!.options!.body!)).toEqual({ trackName: 'Song', artistName: 'Artist', albumName: 'Album', duration: 100.5, plainLyrics: 'One\nTwo', syncedLyrics: '[00:01.00] One\n[01:02.50] Two' });
  });
});
