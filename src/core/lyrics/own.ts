import { detect } from 'tinyld/light';
import type { Lyrics, LyricsLine } from '../types';
import { parseSynced } from './lyrics';
const KEY = 'ss_lyrics_own_v1';
/** A line in the editor; without `time` it is not timed yet. */
export type DraftLine = Omit<LyricsLine, 'time'> & { time?: number };
interface Entry { lines?: readonly LyricsLine[]; draft?: readonly DraftLine[] }
/** Texts timed by the listener. They go before the texts of the services. */
export interface OwnLyricsApi {
  get(trackId: string): Lyrics | undefined;
  draft(trackId: string): readonly DraftLine[] | undefined;
  keepDraft(trackId: string, lines: readonly DraftLine[]): void;
  save(trackId: string, lines: readonly LyricsLine[]): void;
  remove(trackId: string): void;
  /** Another version of the song is chosen: its timing differs, so the text goes back to being a draft. */
  shelve(trackId: string): void;
  ids(): string[];
}
const hundredths = (seconds: number) => Math.round(seconds * 100);
/** `mm:ss.xx` */
export function stampOf(seconds: number): string {
  const total = Math.max(0, hundredths(seconds)), two = (value: number) => String(value).padStart(2, '0');
  return `${two(Math.floor(total / 6000))}:${two(Math.floor(total / 100) % 60)}.${two(total % 100)}`;
}
export const isTimed = (line: DraftLine): line is LyricsLine => line.time !== undefined;
export const inOrder = (lines: readonly LyricsLine[]): LyricsLine[] => [...lines].sort((a, b) => a.time - b.time);
export const toLrc = (lines: readonly DraftLine[]): string => lines.map(line => isTimed(line) ? `[${stampOf(line.time)}] ${line.text}`.trimEnd() : line.text).join('\n');
/** LRC, plain text or a mix of both. Word timings of `known` lines that did not change are kept. */
export function parseDraft(text: string, known: readonly DraftLine[] = []): DraftLine[] {
  const key = (line: DraftLine) => `${hundredths(line.time ?? 0)} ${line.text}`;
  const worded = new Map(known.filter(line => line.words && isTimed(line)).map(line => [key(line), line]));
  const lines = text.split(/\r?\n/).flatMap((raw): DraftLine[] => {
    const timed = parseSynced(raw);
    if (timed.length) return timed.map(line => line.words ? line : worded.get(key(line)) ?? line);
    const plain = /^\s*\[[a-z]+:.*\]\s*$/i.test(raw) ? '' : raw.replace(/\s+/g, ' ').trim();
    return plain ? [{ text: plain }] : [];
  });
  return lines.every(isTimed) ? inOrder(lines) : lines;
}
/** Moves a line together with its words. */
export function timeLine(line: DraftLine, time: number): LyricsLine {
  const at = Math.max(0, hundredths(time) / 100), by = at - (line.time ?? at);
  return { ...line, time: at, ...(line.words ? { words: line.words.map(word => ({ ...word, time: word.time + by, ...(word.end !== undefined ? { end: word.end + by } : {}) })) } : {}) };
}
export function createOwnLyrics(storage: Pick<Storage, 'getItem' | 'setItem'> | undefined, changed: (trackId: string) => void): OwnLyricsApi {
  let entries: Record<string, Entry> = {};
  try { const saved = JSON.parse(storage?.getItem(KEY) ?? 'null'); if (saved && typeof saved === 'object') entries = saved; } catch { /* Damaged data: start empty. */ }
  const entry = (id: string): Entry => Object.hasOwn(entries, id) ? entries[id]! : {};
  function write(id: string, { lines, draft }: Entry) {
    const { [id]: _, ...rest } = entries;
    entries = lines?.length || draft?.length ? { ...rest, [id]: { ...(lines?.length ? { lines } : {}), ...(draft?.length ? { draft } : {}) } } : rest;
    try { storage?.setItem(KEY, JSON.stringify(entries)); } catch { /* Kept in memory. */ }
  }
  return {
    get(trackId) {
      const { lines } = entry(trackId); if (!lines?.length) return undefined;
      const words = lines.every(line => !line.text || !!line.words?.length);
      return { trackId, providerId: 'own', creditKey: 'lyrics.own', language: detect(lines.map(line => line.text).join(' ')) || 'und', lines, synced: true, ...(words ? { words: true } : {}) };
    },
    draft: id => entry(id).draft,
    keepDraft: (id, draft) => write(id, { ...entry(id), draft }),
    save(id, lines) { write(id, { lines: inOrder(lines) }); changed(id); },
    remove(id) { write(id, {}); changed(id); },
    shelve(id) { const { lines, draft } = entry(id); if (lines) { write(id, { draft: draft ?? lines }); changed(id); } },
    ids: () => Object.keys(entries),
  };
}
