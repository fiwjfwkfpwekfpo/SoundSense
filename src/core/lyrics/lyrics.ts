import { detect } from 'tinyld/light';
import type { HttpClient } from '../system/http';
import type { LibraryApi } from '../api';
import type { Extensions } from '../runtime';
import type { Lyrics, LyricsLine, LyricsMatch, LyricsWord, Track } from '../types';
import { parseLyricsfile } from './lyricsfile';

/**
 * Lyrics chain modelled on Riff (MIT): lyrics do not depend on the service that
 * streams the track. Every provider is asked by artist + title (+ duration). Which
 * answer wins is decided by the lyrics registry: the most precise text (word timings >
 * line timings > plain), then the user's provider order.
 * Default order: Yandex (when signed in) → LRCLIB → Deezer → Musixmatch → Genius (plain only).
 */
export interface RawLyrics { match?: LyricsMatch; musixmatchId?: string; synced?: string; plain?: string; /** Already timed lines (with word timings), e.g. from Deezer. */ lines?: LyricsLine[] }
export const DEFAULT_LYRICS_ORDER = 'ya,lrclib,deezer,ytmusic,musixmatch,genius';

// Words that mark another version of a song: the same words, but another length and timing.
const FASTER_WORDS = 'sped(?:\\s*up)?|speed\\s*up|nightcore|спид\\s*ап|ускоренн\\p{L}*', SLOWER_WORDS = 'slowed|замедленн\\p{L}*';
const VERSION_WORDS = `remix|rmx|reverb|bass\\s*boost(?:ed)?|hardstyle|ремикс|${FASTER_WORDS}|${SLOWER_WORDS}`;
const marked = (words: string) => new RegExp(`(?<![\\p{L}\\p{N}])(?:${words})(?![\\p{L}\\p{N}])`, 'iu');
const VERSION = marked(VERSION_WORDS), FASTER = marked(FASTER_WORDS), SLOWER = marked(SLOWER_WORDS);
const VERSION_TAIL = new RegExp(`\\s+(?:${VERSION_WORDS})(?:\\s*(?:\\+|&|and)\\s*(?:${VERSION_WORDS}))*(?:\\s+(?:versio|верси)\\p{L}*)?\\s*$`, 'iu');
const NOISE = /official|audio|video|lyrics?|visuali[sz]er|clip|клип|премьера|\bhd\b|4k|remaster|\bprod\b|produced|\bfeat\b|\bft\b|\bp\.|\bp\/|unreleased|demo|snippet|leak|слив|\bmp3\b|альбом|album|on all platforms|mastered/i;
const EMOJI = /[\p{Extended_Pictographic}\uFE0F\u200D]|<3/gu;
const BRACKETS = /\s*[([{][^)\]}]*(?:[)\]}]|$)/g;
export const isVersion = (title: string) => VERSION.test(title);
/** The same recording at another speed. */
export const isResped = (title: string) => FASTER.test(title) || SLOWER.test(title);
export const stripVersion = (title: string) => title.replace(/\s*[([{]([^)\]}]*)(?:[)\]}]|$)/g, (all, inner: string) => VERSION.test(inner) ? ' ' : all).replace(VERSION_TAIL, '').replace(/\s*[-–—|/]+\s*$/, '').replace(/\s+/g, ' ').trim();
export function cleanTitle(value: string): string {
  return value.replace(/\.(?:mp3|wav|flac|m4a)\s*$/i, '').replace(EMOJI, ' ')
    .replace(/\s*[([{]([^)\]}]*)(?:[)\]}]|$)/g, (all, inner: string) => NOISE.test(inner) ? ' ' : all)
    .replace(/\s*(?:\/\/|\|)\s*(?:prod|p\.).*$/i, '').replace(/\s+(?:prod\.?|prod by|produced by|p\.)\s+\S.*$/i, '')
    .replace(/\s+(?:feat\.?|ft\.?)\s+.*$/i, '').replace(/\s*\|\s*(?:original|sped up songs?|speed up songs?)\s*\|?\s*$/i, '')
    .replace(/\s*[-–—|/]+\s*$/, '').replace(/["«»“”]/g, ' ').replace(/\s+/g, ' ').trim();
}
const ARTIST_SPLIT = /\s*(?:,|&|\+|\/|;|\s(?:x|х|feat\.?|ft\.?|и|and|vs\.?|w\/)\s)\s*/i;
export function artistNames(value: string): string[] {
  return value.replace(/\s*-\s*topic$/i, '').replace(/\bvevo\b/gi, '').replace(EMOJI, ' ').replace(/\s*[([{][^)\]}]*[)\]}]/g, ' ').replace(/https?:\/\/\S+|\b[\w.-]+\.(?:com|ru|me)\/\S*|@/gi, ' ').split(ARTIST_SPLIT).map(name => name.trim()).filter(Boolean);
}
export function cleanArtist(value: string): string { return artistNames(value)[0] ?? ''; }
const norm = (value: string) => value.toLowerCase().replace(/ё/g, 'е').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const LATIN: Record<string, string> = { а: 'a', б: 'b', в: 'v', г: 'g', д: 'd', е: 'e', ж: 'zh', з: 'z', и: 'i', й: 'y', к: 'k', л: 'l', м: 'm', н: 'n', о: 'o', п: 'p', р: 'r', с: 's', т: 't', у: 'u', ф: 'f', х: 'h', ц: 'ts', ч: 'ch', ш: 'sh', щ: 'sch', ъ: '', ы: 'y', ь: '', э: 'e', ю: 'yu', я: 'ya', і: 'i', ї: 'i', є: 'e', ґ: 'g', ә: 'a', ғ: 'g', қ: 'k', ң: 'n', ө: 'o', ұ: 'u', ү: 'u', һ: 'h' };
/** Spelling-insensitive form, so Cyrillic and Latin spellings meet: ДЖАМА, DZHAMA and Dzama give one key. */
const key = (value: string) => norm(value.normalize('NFD').replace(/(?![\u0306\u0308])\p{M}/gu, '')).replace(/[\u0400-\u04ff]/g, c => LATIN[c] ?? c)
  .replace(/shch|sch/g, 's').replace(/sh/g, 's').replace(/zh/g, 'z').replace(/kh/g, 'h').replace(/ch/g, 'c').replace(/ts|tz/g, 'c')
  .replace(/[iyj]([aeou])/g, '$1').replace(/[yj]/g, 'i').replace(/w/g, 'v').replace(/ck|q/g, 'k').replace(/ph/g, 'f').replace(/x/g, 'ks')
  .replace(/(\p{L})\1+/gu, '$1').replace(/\s+/g, '');
function similarity(a: string, b: string): number {
  if (a === b) return 1; if (!a || !b) return 0;
  const row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) { let diagonal = row[0]!; row[0] = i; for (let j = 1; j <= b.length; j++) { const above = row[j]!; row[j] = Math.min(above + 1, row[j - 1]! + 1, diagonal + (a[i - 1] === b[j - 1] ? 0 : 1)); diagonal = above; } }
  return 1 - row[b.length]! / Math.max(a.length, b.length);
}
export function sameTitle(title: string, candidateTitle: string): boolean {
  const a = key(cleanTitle(title)), b = key(cleanTitle(candidateTitle)), bare = key(cleanTitle(title).replace(BRACKETS, ' '));
  return !!a && !!b && (a === b || (!!bare && bare === key(cleanTitle(candidateTitle).replace(BRACKETS, ' '))) || (Math.min(a.length, b.length) > 3 && Math.min(a.length, b.length) * 2 >= Math.max(a.length, b.length) && (a.includes(b) || b.includes(a)) && !/^(?:\d+|[ivx]+|pt\d+|part\d+|ч\d+|cast\d+)$/.test((a.length > b.length ? a.replace(b, '') : b.replace(a, '')))) || (Math.min(a.length, b.length) >= 6 && similarity(a, b) >= 0.85));
}
export const sameTitleExactly = (title: string, candidateTitle: string) => { const a = key(cleanTitle(title)); return !!a && a === key(cleanTitle(candidateTitle)); };
export function sameArtist(artist: string, candidateArtist: string): boolean {
  const ours = artistNames(artist).map(key).filter(Boolean), theirs = artistNames(candidateArtist).map(key).filter(Boolean), whole = key(candidateArtist);
  return ours.some(x => (x.length >= 3 && whole.includes(x)) || theirs.some(y => x === y || (Math.min(x.length, y.length) >= 3 && (x.includes(y) || y.includes(x))) || (Math.min(x.length, y.length) >= 5 && similarity(x, y) >= 0.8)));
}
/** A title without a single letter or digit ("🙏 . . ."): its signs, else undefined. */
const signs = (title: string) => key(title.replace(BRACKETS, ' ')) ? undefined : title.replace(BRACKETS, ' ').replace(/[\s\uFE0F]+/g, '') || undefined;
/** Such titles are compared sign by sign, and the artist has to be the very same. */
function sameSigns(title: string, artist: string, candidateTitle: string, candidateArtist: string): boolean {
  const ours = signs(title), theirs = artistNames(candidateArtist).map(key);
  return !!ours && ours === signs(candidateTitle) && artistNames(artist).map(key).some(name => !!name && theirs.includes(name));
}
/** Same song: titles match (spelling-insensitive) and any of the track's artists appears among the candidate's. */
export function sameSong(title: string, artist: string, candidateTitle: string, candidateArtist: string): boolean {
  if (!sameArtist(artist, candidateArtist)) return false;
  if (sameTitle(title, candidateTitle)) return true;
  let rest = cleanTitle(title);
  for (const name of artistNames(artist)) rest = rest.replace(new RegExp(`(?<![\\p{L}\\p{N}])${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\p{L}\\p{N}])`, 'giu'), ' ');
  rest = rest.replace(/^[\s\-–—&,:]+|[\s\-–—&,:]+$/g, '').trim();
  return !!rest && rest !== cleanTitle(title) && sameTitle(rest, candidateTitle);
}
/**
 * Title-only search results: the closest one whose artist matches (within the usual duration
 * tolerance), else, when allowed, one with exactly the same title and duration (±2 s).
 */
function byTitle<T>(track: Lookup, list: { item: T; title: string; artist: string; duration?: number }[], tolerance: number): { item: T; loose: boolean } | undefined {
  const near = (duration?: number) => !track.duration || !duration ? Infinity : Math.abs(duration - track.duration);
  if (track.deep) tolerance = 15;
  const artist = list.filter(c => sameSong(track.title, track.artist.name, c.title, c.artist) && (track.version || near(c.duration) <= tolerance || near(c.duration) === Infinity)).sort((a, b) => near(a.duration) - near(b.duration))[0];
  if (artist) return { item: artist.item, loose: false };
  // The artist glued to the title ("SNIZOV Кандагар", "kyNZai-Стреляй") or standing in an identical title ("дора дура" by Дора).
  const ours = key(track.title), glued = !track.whole ? undefined : list.filter(c => { const theirs = key(cleanTitle(c.title)); return artistNames(c.artist).some(name => { const a = key(name); return a.length >= 3 && (ours === a + theirs || ours === theirs + a || (ours === theirs && ours.includes(a))); }) && (track.version || near(c.duration) <= tolerance || near(c.duration) === Infinity); }).sort((a, b) => near(a.duration) - near(b.duration))[0];
  if (glued) return { item: glued.item, loose: false };
  const same = track.loose ? list.filter(c => sameTitleExactly(track.title, c.title)) : [];
  const exact = track.deep || new Set(same.map(c => key(c.artist))).size === 1 ? same.filter(c => near(c.duration) <= 2).sort((a, b) => near(a.duration) - near(b.duration))[0] : undefined;
  return exact ? { item: exact.item, loose: true } : undefined;
}
/** A wider search may land on another edit: its timing is kept only for a close length. */
function looser(duration: number | undefined, raw: RawLyrics): RawLyrics {
  const length = raw.match?.duration;
  if (!length || !duration || Math.abs(length - duration) <= 8 || !(raw.synced || raw.lines?.length)) return raw;
  const text = raw.plain?.trim() || (raw.lines?.length ? raw.lines : parseSynced(raw.synced ?? '')).map(line => line.text).join('\n');
  return { ...(raw.musixmatchId ? { musixmatchId: raw.musixmatchId } : {}), plain: text, match: raw.match };
}
/** Times that run past the end of their own recording: they were copied from another version of the song. */
const borrowed = (lines: readonly { time: number }[], duration: number | undefined) => !!duration && !!lines.length && lines[lines.length - 1]!.time > duration + 2;
/** Another version (remix, sped up) matched the original: the words fit, the timing does not. */
function forVersion(title: string, duration: number | undefined, raw: RawLyrics, length = raw.match?.duration): RawLyrics {
  const match = raw.match;
  if (!isVersion(title) || (isVersion(match?.title ?? '') && (!match?.duration || !duration || Math.abs(match.duration - duration) <= 8)) || !match?.duration || !duration || Math.abs(match.duration - duration) <= 3 || !(raw.synced || raw.lines?.length)) return raw;
  // Sped up / slowed uploads are the original at another speed: its timings scale by the length ratio.
  const ratio = duration / (length || match.duration), faster = FASTER.test(title), slower = SLOWER.test(title), remixed = /remix|rmx|ремикс|hardstyle|bass\s*boost/i.test(title);
  if (!remixed && ((faster && ratio >= 0.6 && ratio <= 0.97) || (slower && ratio >= 1.03 && ratio <= 1.6))) {
    const lines = raw.lines?.length ? raw.lines : parseSynced(raw.synced ?? '');
    if (lines.some(line => line.text)) return { ...raw, synced: undefined, lines: lines.map(line => ({ ...line, time: line.time * ratio, ...(line.words ? { words: line.words.map(word => ({ ...word, time: word.time * ratio, ...(word.end !== undefined ? { end: word.end * ratio } : {}) })) } : {}) })), match } as RawLyrics;
  }
  const text = raw.plain?.trim() || (raw.lines?.length ? raw.lines : parseSynced(raw.synced ?? '')).map(line => line.text).join('\n');
  return { ...(raw.musixmatchId ? { musixmatchId: raw.musixmatchId } : {}), plain: text, match } as RawLyrics;
}

const stamp = (minutes: string, seconds: string) => Number(minutes) * 60 + Number(seconds.replace(':', '.'));
/** Enhanced LRC word stamps (`<mm:ss.xx>word <mm:ss.xx>word`) of one line; none when the line has fewer than two. */
function wordStamps(content: string): LyricsWord[] | undefined {
  const parts = [...content.matchAll(/<(\d{1,3}):(\d{1,2}(?:[.:]\d{1,3})?)>([^<]*)/g)];
  if (parts.length < 2) return undefined;
  const words: LyricsWord[] = [];
  for (const part of parts) {
    const time = stamp(part[1]!, part[2]!), text = part[3]!;
    // An empty tail after the last word is its end time.
    if (!text.trim()) { const last = words[words.length - 1]; if (last && last.end === undefined) last.end = time; continue; }
    words.push({ time, text: text.replace(/\s+/g, ' ') });
  }
  if (words.length < 2) return undefined;
  words[words.length - 1]!.text = words[words.length - 1]!.text.trimEnd();
  return words;
}
/** LRC (`[mm:ss.xx]`, several stamps per line, optional `<mm:ss.xx>` word stamps) or Musixmatch JSON subtitles → lines. */
export function parseSynced(text: string): LyricsLine[] {
  const trimmed = text.trim();
  if (trimmed.startsWith('[{')) {
    try { return (JSON.parse(trimmed) as { text?: string; time?: { total?: number } }[]).flatMap(item => Number.isFinite(item.time?.total) ? [{ time: item.time!.total!, text: (item.text ?? '').trim() }] : []).sort((a, b) => a.time - b.time); } catch { return []; }
  }
  const lines: LyricsLine[] = [];
  for (const raw of trimmed.split(/\r?\n/)) {
    const stamps = [...raw.matchAll(/\[(\d{1,3}):(\d{1,2}(?:[.:]\d{1,3})?)\]/g)]; if (!stamps.length) continue;
    const tagged = raw.replace(/\[\d{1,3}:\d{1,2}(?:[.:]\d{1,3})?\]/g, ''), content = tagged.replace(/<\d{1,3}:\d{1,2}(?:[.:]\d{1,3})?>/g, '').replace(/\s+/g, ' ').trim();
    // Word stamps only make sense for a line sung once.
    const words = stamps.length === 1 ? wordStamps(tagged) : undefined;
    for (const item of stamps) lines.push({ time: stamp(item[1]!, item[2]!), text: content, ...(words ? { words } : {}) });
  }
  return lines.sort((a, b) => a.time - b.time);
}
export function parsePlain(text: string): LyricsLine[] {
  return text.replace(/\r/g, '').split('\n').map(line => line.replace(/\[\d{1,3}:\d{1,2}(?:[.:]\d{1,3})?\]/g, '').trim())
    .filter((line, index, all) => line || (index > 0 && all[index - 1])).map(text => ({ time: 0, text }));
}
/**
 * Timed text that cannot belong to this recording: the first line starts after the
 * track ends, or the last one comes long after it (a different edit or version).
 */
export function fitsDuration(lines: readonly LyricsLine[], duration: number | undefined): boolean {
  if (!duration || !lines.length) return true;
  const first = lines.find(line => line.text);
  return !!first && first.time < duration && lines[lines.length - 1]!.time <= duration + 15;
}
// Services without a subscription answer with a short notice instead of the text.
export function isPaywallNotice(lines: readonly { text: string }[]) {
  const text = lines.map(line => line.text).join(' ').trim();
  return text.length < 200 && /подписк|оплат|subscri|premium|плюс/i.test(text) && /текст|lyric/i.test(text);
}

export function toLyrics(trackId: string, raw: RawLyrics | null, creditKey: string, duration?: number): Lyrics | null {
  if (!raw) return null;
  const result = buildLyrics(trackId, raw, creditKey, duration);
  return result && isPaywallNotice(result.lines) ? null : result && raw.match ? { ...result, match: raw.match } : result;
}

function buildLyrics(trackId: string, raw: RawLyrics, creditKey: string, duration?: number): Lyrics | null {
  const parsed = raw.lines?.length ? [...raw.lines].sort((a, b) => a.time - b.time) : raw.synced ? parseSynced(raw.synced) : [];
  const synced = fitsDuration(parsed, duration) ? parsed.filter((line, index, all) => line.text || index < all.length - 1) : [];
  if (synced.some(line => line.text)) {
    const sample = synced.map(line => line.text).join(' '), words = synced.every(line => !line.text || !!line.words?.length);
    return { trackId, ...(raw.musixmatchId ? { musixmatchId: raw.musixmatchId } : {}), language: detect(sample) || 'und', lines: synced, creditKey, synced: true, ...(words ? { words: true } : {}) };
  }
  const text = raw.plain || raw.synced || '';
  const plain = parsePlain(text); if (!plain.some(line => line.text)) return null;
  return { trackId, ...(raw.musixmatchId ? { musixmatchId: raw.musixmatchId } : {}), language: detect(text) || 'und', lines: plain, creditKey, synced: false };
}

/** Genius puts its page header (contributors, translations menu, "<title> Lyrics") inside the lyrics container. */
function dropExcluded(html: string): string {
  let out = '', position = 0;
  for (;;) {
    const at = html.indexOf('data-exclude-from-selection="true"', position), start = at < 0 ? -1 : html.lastIndexOf('<div', at);
    if (start < position) return out + html.slice(position);
    out += html.slice(position, start);
    let depth = 0, cursor = start;
    for (;;) {
      const open = html.indexOf('<div', cursor), close = html.indexOf('</div>', cursor); if (close < 0) return out;
      if (open >= 0 && open < close) { depth++; cursor = open + 4; } else { depth--; cursor = close + 6; if (!depth) break; }
    }
    position = cursor;
  }
}
const character = (code: number) => code <= 0x10ffff ? String.fromCodePoint(code) : '';
export function extractGenius(html: string): string {
  let collected = '', position = 0;
  const marker = 'data-lyrics-container="true"';
  while (true) {
    const at = html.indexOf(marker, position); if (at < 0) break;
    const start = html.indexOf('>', at) + 1; let depth = 1, cursor = start;
    while (depth > 0 && cursor < html.length) {
      const open = html.indexOf('<div', cursor), close = html.indexOf('</div>', cursor); if (close < 0) { depth = -1; break; }
      if (open >= 0 && open < close) { depth++; cursor = open + 4; } else { depth--; if (!depth) { collected += (collected ? '\n' : '') + html.slice(start, close); position = close + 6; } cursor = close + 6; }
    }
    if (depth !== 0) break;
  }
  const decoded = dropExcluded(collected).replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#0?39;|&apos;/g, "'").replace(/&nbsp;/g, ' ')
    .replace(/&#(\d+);/g, (_m, code: string) => character(Number(code))).replace(/&#x([0-9a-f]+);/gi, (_m, code: string) => character(parseInt(code, 16)));
  return decoded.replace(/\[[^\]]*\]/g, '').replace(/\n{3,}/g, '\n\n').split('\n').map(line => line.trim())
    .filter(line => !/^\d*\s*Contributors/i.test(line) && !(/Lyrics$/i.test(line) && line.length < 60 && !/\s{1}\S+\s{1}\S+\s/.test(line))).join('\n').trim();
}

/** The two parts of an upload titled "Artist - Title". */
export function uploadTitle(track: Pick<Track, 'title'> & { sources?: Track['sources'] }): { title: string; left?: string; right?: string } {
  // Only uploads (SoundCloud, YouTube) put the artist into the title; tagged files and catalogues do not.
  const uploaded = !track.sources || track.sources.some(source => ['sc', 'yt', 'ytm'].includes(source.kind));
  const title = track.title.replace(EMOJI, ' ').replace(/\s+/g, ' ').trim();
  const split = uploaded ? /^\s*(.+?)(?:\s+[-–—]{1,2}\s+|\s+[-–—]{1,2}(?=\S)|(?<=\S)[-–—]{1,2}\s+|\s*\/\/\s*)(.+)$/.exec(title) : null;
  return { title, left: split?.[1]!.trim(), right: split?.[2]!.trim() };
}

/**
 * Searches to try for a track, best first. SoundCloud uploads are often titled "Artist - Title"
 * (sometimes "Title - Artist") with the uploader as the artist. The last ones search by the title
 * alone: a result counts when any of the track's artists matches, or, for uploads from other
 * accounts, when the whole title and the duration (±2 s) match.
 */
type Query = { title: string; artist: string; byTitle?: boolean; loose?: boolean; whole?: boolean };
/** A track as one search sees it: the query's title and artists plus how to judge the results. */
type Lookup = Track & { byTitle?: boolean; loose?: boolean; whole?: boolean; first?: boolean; version?: boolean; deep?: boolean };
export function queries(track: Pick<Track, 'title' | 'artist'> & { sources?: Track['sources']; duration?: number }): Query[] {
  const result: Query[] = [];
  const { title, left, right } = uploadTitle(track);
  if (left && right && left.length < 80) result.push({ artist: left, title: right });
  result.push({ artist: track.artist.name, title });
  if (left && right && right.length < 80) result.push({ artist: right, title: left });
  for (const item of [...result]) { const bare = item.title.replace(BRACKETS, ' ').replace(/\s+/g, ' ').trim(); if (bare && bare !== item.title) result.push({ ...item, title: bare }); }
  if (isVersion(title)) for (const item of [...result]) { const original = stripVersion(item.title); if (original && original !== item.title) result.push({ ...item, title: original }); }
  // Names the title itself carries: "feat. X" and "(X)".
  const featured = [...(/(?:feat\.?|ft\.?)\s+([^()[\]]+)/i.exec(track.title)?.[1] ?? '').split(ARTIST_SPLIT), ...[...track.title.matchAll(/[([{]([^)\]}]+)[)\]}]/g)].map(m => m[1]!).filter(inner => !NOISE.test(inner) && !VERSION.test(inner))];
  for (const [main, other] of right ? [[right, left!], ...(artistNames(left!).length > 1 ? [] : [[left!, right]])] : [[title, '']]) {
    const bare = stripVersion(cleanTitle(main!)).replace(BRACKETS, ' ').replace(/\s+/g, ' ').trim();
    if (bare) result.push({ artist: [other, track.artist.name, ...featured].filter(Boolean).join(', '), title: bare, byTitle: true, whole: !right, loose: !right && !!track.duration && !isVersion(title) && key(bare).length >= 5 });
  }
  return result.filter((item, index) => !(key(cleanTitle(item.title)) === key(cleanArtist(item.artist)) && key(cleanTitle(item.title)) !== key(item.title)) && result.findIndex(other => norm(cleanTitle(other.title)) === norm(cleanTitle(item.title)) && (item.byTitle ? !!other.byTitle : !other.byTitle && norm(cleanArtist(other.artist)) === norm(cleanArtist(item.artist)))) === index);
}

export const LRCLIB_HEADERS = { 'User-Agent': 'SoundSense (https://github.com/fiwjfwkfpwekfpo/SoundSense)' };
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124 Safari/537.36';

export function registerLyrics(extensions: Extensions, library: Pick<LibraryApi, 'getTrack'>, http: HttpClient, yandex?: {
  lyrics(id: string, signal?: AbortSignal): Promise<RawLyrics | null>;
  search(query: string, signal?: AbortSignal): Promise<{ tracks: readonly Track[] }>;
  signedIn(): Promise<boolean>;
}, storage?: Pick<Storage, 'getItem' | 'setItem'>, learn?: (track: Track, source: string, match: LyricsMatch | undefined) => void, uploads?: (query: string, signal?: AbortSignal) => Promise<readonly Track[]>) {
  extensions.lyrics.titleOf = id => library.getTrack(id)?.title;
  const json = async <T,>(url: string, signal?: AbortSignal, headers?: Record<string, string>) => JSON.parse(await http.text(url, signal, headers ? { headers } : undefined)) as T;
  const cache = new Map<string, Lyrics | null>();
  /*
   * Answers are also kept across restarts: a found text for 30 days, "nothing found" for
   * 3 days. Replaying a track shows its lyrics at once instead of after 0.3–3 s of lookups.
   */
  const STORE_KEY = 'ss_lyrics_cache_v4', STORE_LIMIT = 160, STORE_CHARS = 1_500_000, NONE_LIMIT = 600, SAVE_MS = 2000, FOUND_MS = 30 * 86_400_000, NONE_MS = 3 * 86_400_000;
  let stored: Record<string, { v: Lyrics | null; at: number }> = {};
  try { for (const old of ['ss_lyrics_cache_v1', 'ss_lyrics_cache_v2', 'ss_lyrics_cache_v3']) if (storage?.getItem(old)) storage.setItem(old, ''); } catch { /* Left as is. */ }
  try { const saved = JSON.parse(storage?.getItem(STORE_KEY) ?? '{}'); if (saved && typeof saved === 'object') stored = saved; } catch { /* Start empty. */ }
  for (const [key, { v }] of Object.entries(stored)) { const track = v?.match && library.getTrack(v.trackId); if (track) learn?.(track, key.slice(0, key.indexOf(':')), v.match); }
  const fromStore = (key: string): Lyrics | null | undefined => { const entry = stored[key]; if (!entry || Date.now() - entry.at > (entry.v ? FOUND_MS : NONE_MS) || (entry.v && isPaywallNotice(entry.v.lines))) return undefined;
    return entry.v && borrowed(entry.v.lines, entry.v.match?.duration) && isVersion(library.getTrack(entry.v.trackId)?.title ?? '') ? undefined : entry.v; };
  const toStore = (key: string, value: Lyrics | null) => {
    if (!storage) return;
    delete stored[key]; stored[key] = { v: value, at: Date.now() };
    // "Nothing found" takes a few bytes: counted apart, it does not push texts out.
    const same = Object.keys(stored).filter(item => !stored[item]!.v === !value), limit = value ? STORE_LIMIT : NONE_LIMIT;
    for (const old of same.slice(0, Math.max(0, same.length - limit))) delete stored[old];
    // Every provider answers within seconds of the others and the texts take megabytes: one write covers them all.
    saveTimer ??= setTimeout(flush, SAVE_MS);
  };
  let saveTimer: ReturnType<typeof setTimeout> | undefined;
  function flush() {
    if (saveTimer === undefined) return;
    clearTimeout(saveTimer); saveTimer = undefined;
    // Word timings make a text several times larger: the oldest texts go when all of them together get too big.
    let saved = JSON.stringify(stored);
    for (const texts = Object.keys(stored).filter(item => stored[item]!.v); saved.length > STORE_CHARS && texts.length; saved = JSON.stringify(stored)) for (const old of texts.splice(0, 10)) delete stored[old];
    try { storage?.setItem(STORE_KEY, saved); } catch { /* Memory only. */ }
  }
  let asked: { query: string; answer: Promise<readonly Track[]> } | undefined;
  /** Lyrics services cut lengths to whole seconds, which adds up to most of a second by the end of a stretched text: an upload of the original knows better. */
  async function originalLength({ title, artist, duration }: LyricsMatch): Promise<number | undefined> {
    if (!duration || !Number.isInteger(duration)) return duration;
    if (uploads && title && artist) {
      const query = `${artist} ${title}`;
      if (asked?.query !== query) asked = { query, answer: uploads(query, AbortSignal.timeout(3000)).catch(() => []) };
      const lengths = (await asked.answer).filter(item => !isVersion(item.title) && queries(item).some(query => sameSong(query.title, `${query.artist}, ${item.artist.name}`, title, artist))).map(item => item.duration).filter(length => length > duration - .6 && length < duration + 1.1);
      if (lengths.length) return lengths.sort((a, b) => Math.abs(a - duration - .5) - Math.abs(b - duration - .5))[0];
    }
    return duration + .5;
  }
  const wrap = (id: string, titleKey: string, find: (track: Lookup, signal?: AbortSignal) => Promise<RawLyrics | null>) => extensions.lyrics.register({ id, titleKey, async find(trackId, signal, options) {
    const track = library.getTrack(trackId); if (!track) return null;
    // Asked again: a service that answered "nothing" searches wider; one that failed is simply asked again.
    const key = `${id}:${trackId}`, deep = !!options?.deeper && (cache.has(key) ? cache.get(key) === null : fromStore(key) === null);
    if (!deep) {
      const remembered = cache.has(key) ? undefined : fromStore(key);
      if (options?.trace && (cache.has(key) || remembered !== undefined)) options.trace.cached = true;
      if (cache.has(key)) return cache.get(key)!;
      if (remembered !== undefined) {
        const value = remembered ? { ...remembered, language: detect(remembered.lines.map(line => line.text).join(' ')) || 'und' } : null;
        cache.set(key, value); return value;
      }
    }
    // A slow service must not hold up the next one in the chain.
    const timeout = AbortSignal.timeout(9000), combined = signal ? AbortSignal.any([signal, timeout]) : timeout;
    try {
      const attempt = async () => { for (const [index, query] of (deep && signs(track.title) ? [{ title: track.title, artist: track.artist.name } as Query] : queries(track)).entries()) { const raw = await find({ ...track, title: query.title, artist: { ...track.artist, name: query.byTitle ? query.artist : `${query.artist}, ${track.artist.name}` }, byTitle: query.byTitle, loose: query.loose, whole: query.whole, first: index === 0, version: isVersion(track.title), deep }, combined); if (raw) return forVersion(track.title, track.duration, deep ? looser(track.duration, raw) : raw, raw.match && isResped(track.title) ? await originalLength(raw.match) : undefined); } return null; };
      const value = toLyrics(trackId, await Promise.race([attempt(), new Promise<never>((_, reject) => combined.addEventListener('abort', () => reject(new DOMException('Timed out', 'TimeoutError')), { once: true }))]), titleKey, track.duration);
      if (value) learn?.(track, id, value.match);
      cache.set(key, value); if (cache.size > 200) cache.delete(cache.keys().next().value!);
      // "Nothing" from Yandex (signed out) or Musixmatch (temporarily blocked) may change soon: only keep real answers there.
      if (value || (!deep && (id === 'lrclib' || id === 'genius' || id === 'deezer' || id === 'ytmusic'))) toStore(key, value);
      return value;
    } catch (error) { signal?.throwIfAborted(); if ((error as { status?: number }).status === 404) { if (options?.trace) options.trace.status = 404; cache.set(key, null); return null; } throw error; }
  } });
  const dispose: (() => void)[] = [];
  if (yandex) dispose.push(wrap('ya', 'provider.yandex', async (track, signal) => {
    if (track.byTitle || !await yandex.signedIn()) return null;
    let id = track.sources.find(source => source.kind === 'ya')?.externalId;
    if (!id) { const found = (await yandex.search(`${cleanArtist(track.artist.name)} ${cleanTitle(track.title)}`, signal)).tracks.find(item => sameSong(track.title, track.artist.name, item.title, item.artist.name) && (!track.duration || !item.duration || Math.abs(item.duration - track.duration) <= (track.version ? Infinity : track.deep ? 15 : 6))); id = found?.sources.find(source => source.kind === 'ya')?.externalId; }
    return id ? yandex.lyrics(id, signal) : null;
  }));
  dispose.push(wrap('lrclib', 'provider.lrclib', async (track, signal) => {
    const title = cleanTitle(track.title), artist = cleanArtist(track.artist.name), headers = LRCLIB_HEADERS;
    type Item = { hasWordSync?: boolean; lyricsfile?: string | null; trackName?: string; artistName?: string; duration?: number; instrumental?: boolean; syncedLyrics?: string | null; plainLyrics?: string | null };
    const timed = (item: Item) => { if (!item.hasWordSync || !item.lyricsfile) return undefined; const lines = parseLyricsfile(item.lyricsfile); return lines.some(line => line.words) ? lines : undefined; };
    /** A sped up upload often carries the times of the original; the original itself is of more use then. */
    const usable = (raw: RawLyrics | null) => !track.version || !raw?.synced || !borrowed(parseSynced(raw.synced), raw.match?.duration);
    const pick = (item: Item | undefined): RawLyrics | null => item && !item.instrumental && (item.syncedLyrics || item.plainLyrics) ? { lines: timed(item), synced: item.syncedLyrics ?? undefined, plain: item.plainLyrics ?? undefined, match: { title: item.trackName, artist: item.artistName, duration: item.duration } } as RawLyrics : null;
    const get = async (withDuration: boolean) => { const url = new URL('https://lrclib.net/api/get'); url.searchParams.set('artist_name', artist); url.searchParams.set('track_name', title); if (withDuration && track.duration) url.searchParams.set('duration', String(Math.round(track.duration))); try { return pick(await json<Item>(url.href, signal, headers)); } catch (error) { signal?.throwIfAborted(); if ((error as { status?: number }).status === 404) return null; throw error; } };
    // The exact lookup and the search run together; the search covers uploads whose duration differs.
    if (track.byTitle) {
      const list = await json<Item[]>(`https://lrclib.net/api/search?${new URLSearchParams({ track_name: title })}`, signal, headers).catch(error => { if ((error as { status?: number }).status === 400) return [] as Item[]; throw error; });
      const found = byTitle(track, list.filter(item => !item.instrumental && usable(pick(item))).map(item => ({ item, title: item.trackName ?? '', artist: item.artistName ?? '', duration: item.duration })), 8);
      const raw = found && pick(found.item);
      return raw || null;
    }
    // A failed search (429, timeout) must not be remembered as "no lyrics".
    let searchFailed: unknown;
    const searching = json<Item[]>(`https://lrclib.net/api/search?${new URLSearchParams({ q: `${artist} ${title}` })}`, signal, headers).catch(error => { searchFailed = error; return [] as Item[]; });
    const given = track.first ? await get(true) : null, exact = usable(given) ? given : null; if (exact?.lines) return exact;
    // Lines are already here: the search for word timings must not hold them back.
    const list = await (exact?.synced ? Promise.race([searching, new Promise<Item[]>(done => setTimeout(done, 1500, []))]) : searching);
    const similar = list.filter(item => sameSong(track.title, track.artist.name, item.trackName ?? '', item.artistName ?? '') && (!track.duration || !item.duration || Math.abs(item.duration - track.duration) <= (track.version ? Infinity : track.deep ? 15 : 8)))
      .sort((a, b) => Math.abs((a.duration ?? 0) - (track.duration ?? 0)) - Math.abs((b.duration ?? 0) - (track.duration ?? 0)));
    const sound = similar.filter(item => usable(pick(item))), matching = sound.some(item => item.syncedLyrics) ? sound : similar;
    // Word timings are worth another upload of the same length; anything further off is not.
    const worded = matching.find(item => item.hasWordSync && item.lyricsfile && (!track.duration || !item.duration || Math.abs(item.duration - track.duration) <= 2));
    const found = pick(worded) ?? (exact?.synced ? exact : null) ?? pick(matching.find(item => item.syncedLyrics)) ?? exact ?? given ?? pick(matching[0]);
    if (!found && searchFailed) throw searchFailed;
    return found;
  }));
  /*
   * Deezer: the public catalogue search finds the track, the web player's GraphQL API
   * gives its lyrics — often with word timings. Both work with an anonymous session.
   */
  let deezerToken: { value: string; until: number } | undefined;
  const deezerJwt = async (signal?: AbortSignal, fresh = false) => {
    if (!fresh && deezerToken && deezerToken.until > Date.now()) return deezerToken.value;
    const data = await json<{ jwt?: string }>('https://auth.deezer.com/login/anonymous?jo=p&rto=c&i=c', signal, { 'User-Agent': UA });
    if (!data.jwt) throw new Error('Deezer: no anonymous session');
    deezerToken = { value: data.jwt, until: Date.now() + 4 * 60_000 }; return data.jwt;
  };
  type DeezerLyrics = { text?: string | null; synchronizedLines?: { milliseconds?: number; line?: string }[] | null; synchronizedWordByWordLines?: { start?: number; words?: { start?: number; end?: number; word?: string }[] }[] | null };
  dispose.push(wrap('deezer', 'provider.deezer', async (track, signal) => {
    const title = cleanTitle(track.title), artist = cleanArtist(track.artist.name);
    const found = await json<{ data?: { id?: number | string; title?: string; title_short?: string; duration?: number; artist?: { name?: string } }[] }>(`https://api.deezer.com/search?${new URLSearchParams({ q: track.byTitle ? title : `${artist} ${title}`, limit: track.byTitle ? '25' : '10' })}`, signal, { 'User-Agent': UA });
    const titled = track.byTitle ? byTitle(track, (found.data ?? []).filter(item => item.id).map(item => ({ item, title: item.title_short || item.title || '', artist: item.artist?.name ?? '', duration: item.duration })), 5) : undefined;
    const candidates = titled ? [titled.item] : track.byTitle ? [] : (found.data ?? []).filter(item => item.id && sameSong(track.title, track.artist.name, item.title_short || item.title || '', item.artist?.name ?? '') && (!track.duration || !item.duration || track.version || Math.abs(item.duration - track.duration) <= (track.deep ? 15 : 5)));
    candidates.sort((a, b) => Math.abs((a.duration ?? 0) - (track.duration ?? 0)) - Math.abs((b.duration ?? 0) - (track.duration ?? 0)));
    const id = candidates[0]?.id; if (!id) return null;
    const match = { title: candidates[0]!.title, artist: candidates[0]!.artist?.name, duration: candidates[0]!.duration };
    const body = JSON.stringify({ operationName: 'SongLyrics', variables: { trackId: String(id) }, query: 'query SongLyrics($trackId: String!) { track(trackId: $trackId) { lyrics { text synchronizedLines { milliseconds line } synchronizedWordByWordLines { start words { start end word } } } } }' });
    const ask = async (fresh: boolean) => JSON.parse(await http.text('https://pipe.deezer.com/api', signal, { method: 'POST', body, headers: { 'User-Agent': UA, 'Content-Type': 'application/json', Authorization: `Bearer ${await deezerJwt(signal, fresh)}` } })) as { data?: { track?: { lyrics?: DeezerLyrics | null } | null } };
    let answer;
    try { answer = await ask(false); } catch (error) { if (![401, 403].includes((error as { status?: number }).status ?? 0)) throw error; answer = await ask(true); }
    const lyrics = answer.data?.track?.lyrics; if (!lyrics) return null;
    const timed: LyricsLine[] = [];
    for (const line of lyrics.synchronizedWordByWordLines ?? []) {
      const words = (line.words ?? []).filter(word => word.word?.trim() && Number.isFinite(word.start)).map((word, index, all) => ({ time: word.start! / 1000, ...(Number.isFinite(word.end) && word.end! > word.start! ? { end: word.end! / 1000 } : {}), text: word.word!.trim() + (index < all.length - 1 ? ' ' : '') }));
      if (words.length) timed.push({ time: Math.max(0, (line.start ?? words[0]!.time * 1000) / 1000), text: words.map(word => word.text).join('').trim(), words });
    }
    if (timed.length) return { lines: timed, plain: lyrics.text ?? undefined, match } as RawLyrics;
    const lines = (lyrics.synchronizedLines ?? []).filter(line => Number.isFinite(line.milliseconds)).map(line => ({ time: Math.max(0, line.milliseconds! / 1000), text: (line.line ?? '').trim() }));
    if (lines.some(line => line.text)) return { lines, plain: lyrics.text ?? undefined, match } as RawLyrics;
    return lyrics.text?.trim() ? { plain: lyrics.text, match } as RawLyrics : null;
  }));
  /*
   * YouTube Music: the web client finds the song and its lyrics tab, the Android client gives
   * line timings when the service has them, otherwise the web page gives plain text. No sign-in.
   */
  const ytmClient = { clientName: 'WEB_REMIX', clientVersion: '1.20241211.01.00', hl: 'en', gl: 'US' };
  const ytmAndroid = { clientName: 'ANDROID_MUSIC', clientVersion: '7.21.50', androidSdkVersion: 30, hl: 'en', gl: 'US' };
  const ytm = async (path: string, body: object, signal?: AbortSignal, client: object = ytmClient) => JSON.parse(await http.text(`https://music.youtube.com/youtubei/v1/${path}?prettyPrint=false`, signal, { method: 'POST', body: JSON.stringify({ context: { client }, ...body }), headers: { 'Content-Type': 'application/json', 'User-Agent': UA, Origin: 'https://music.youtube.com' } })) as any;
  const runsText = (runs: { text?: string }[] | undefined) => (runs ?? []).map(run => run.text ?? '').join('');
  dispose.push(wrap('ytmusic', 'provider.ytmusic', async (track, signal) => {
    if (track.loose) return null;
    const found = await ytm('search', { query: `${cleanArtist(track.artist.name)} ${cleanTitle(track.title)}`, params: 'EgWKAQIIAWoKEAkQBRAKEAMQBA%3D%3D' }, signal);
    const songs: { title: string; artist: string; duration: number; videoId: string }[] = [];
    for (const shelf of found?.contents?.tabbedSearchResultsRenderer?.tabs?.[0]?.tabRenderer?.content?.sectionListRenderer?.contents ?? []) for (const item of shelf?.musicShelfRenderer?.contents ?? []) {
      const row = item.musicResponsiveListItemRenderer, columns = row?.flexColumns ?? [];
      const title = runsText(columns[0]?.musicResponsiveListItemFlexColumnRenderer?.text?.runs), meta: any[] = columns[1]?.musicResponsiveListItemFlexColumnRenderer?.text?.runs ?? [];
      const videoId = row?.playlistItemData?.videoId ?? columns[0]?.musicResponsiveListItemFlexColumnRenderer?.text?.runs?.[0]?.navigationEndpoint?.watchEndpoint?.videoId;
      const length = meta.map(run => run.text ?? '').find((text: string) => /^\d+:\d{2}(:\d{2})?$/.test(text));
      const artist = meta.filter(run => run.navigationEndpoint?.browseEndpoint?.browseEndpointContextSupportedConfigs?.browseEndpointContextMusicConfig?.pageType === 'MUSIC_PAGE_TYPE_ARTIST').map(run => run.text).join(', ') || meta[0]?.text || '';
      if (videoId && title) songs.push({ title, artist, duration: length ? length.split(':').reduce((sum: number, part: string) => sum * 60 + Number(part), 0) : 0, videoId });
    }
    const hit = songs.filter(song => sameSong(track.title, track.artist.name, song.title, song.artist) && (!track.duration || !song.duration || track.version || Math.abs(song.duration - track.duration) <= (track.deep ? 15 : 5)))
      .sort((a, b) => Math.abs(a.duration - (track.duration ?? 0)) - Math.abs(b.duration - (track.duration ?? 0)))[0];
    if (!hit) return null;
    const tabs = (await ytm('next', { videoId: hit.videoId }, signal))?.contents?.singleColumnMusicWatchNextResultsRenderer?.tabbedRenderer?.watchNextTabbedResultsRenderer?.tabs ?? [];
    const browseId: string | undefined = tabs.map((tab: any) => tab.tabRenderer?.endpoint?.browseEndpoint?.browseId).find((id: string | undefined) => id?.startsWith('MPLY'));
    if (!browseId) return null;
    const match = { title: hit.title, artist: hit.artist, duration: hit.duration };
    const timed: { lyricLine?: string; cueRange?: { startTimeMilliseconds?: string } }[] | undefined = (await ytm('browse', { browseId }, signal, ytmAndroid).catch(() => null))?.contents?.elementRenderer?.newElement?.type?.componentType?.model?.timedLyricsModel?.lyricsData?.timedLyricsData;
    const lines = (timed ?? []).map(line => ({ time: Number(line.cueRange?.startTimeMilliseconds ?? 0) / 1000, text: (line.lyricLine ?? '').replace(/\uFEFF/g, '').replace(/^♪$/, '').trim() }));
    // Some songs come in the timed layout without any times.
    if (lines.some(line => line.time > 0)) return { lines, match } as RawLyrics;
    if (lines.some(line => line.text)) return { plain: lines.map(line => line.text).join('\n'), match } as RawLyrics;
    const text = runsText((await ytm('browse', { browseId }, signal))?.contents?.sectionListRenderer?.contents?.[0]?.musicDescriptionShelfRenderer?.description?.runs);
    return text.trim() ? { plain: text, match } as RawLyrics : null;
  }));
  // An empty token means Musixmatch refuses anonymous clients for now: do not ask again for a while.
  let mxmToken: { value: string; until: number } | undefined, mxmBlockedUntil = 0;
  dispose.push(wrap('musixmatch', 'provider.musixmatch', async (track, signal) => {
    const base = 'https://apic-desktop.musixmatch.com/ws/1.1/', headers = { 'User-Agent': UA, Cookie: 'x-mxm-token-guid=' };
    if (Date.now() < mxmBlockedUntil || track.byTitle) return null;
    if (!mxmToken || mxmToken.until < Date.now()) {
      const data = await json<{ message?: { body?: { user_token?: string } } }>(`${base}token.get?app_id=web-desktop-app-v1.0`, signal, headers);
      const value = data.message?.body?.user_token; if (!value || /^0+$/.test(value) || /^UpgradeOnly/.test(value)) { mxmBlockedUntil = Date.now() + 30 * 60_000; return null; }
      mxmToken = { value, until: Date.now() + 6 * 60 * 60_000 };
    }
    const query = new URLSearchParams({ app_id: 'web-desktop-app-v1.0', usertoken: mxmToken.value, q_track: cleanTitle(track.title), q_artist: cleanArtist(track.artist.name), subtitle_format: 'lrc', format: 'json', namespace: 'lyrics_richsynched', ...(track.duration ? { q_duration: String(Math.round(track.duration)), f_subtitle_length: String(Math.round(track.duration)), f_subtitle_length_max_deviation: '6' } : {}) });
    type Body<T> = { message?: { body?: T } };
    const data = await json<Body<{ macro_calls?: Record<string, Body<{ track?: { track_id?: number; track_name?: string; artist_name?: string; instrumental?: number; track_length?: number }; subtitle_list?: { subtitle?: { subtitle_body?: string } }[]; lyrics?: { lyrics_body?: string } }>> }>>(`${base}macro.subtitles.get?${query}`, signal, headers);
    const calls = data.message?.body?.macro_calls; if (!calls) return null;
    const info = calls['matcher.track.get']?.message?.body?.track;
    if (!info || info.instrumental || !sameSong(track.title, track.artist.name, info.track_name ?? '', info.artist_name ?? '')) return null;
    const synced = calls['track.subtitles.get']?.message?.body?.subtitle_list?.[0]?.subtitle?.subtitle_body;
    const plain = calls['track.lyrics.get']?.message?.body?.lyrics?.lyrics_body?.replace(/\n*\*{3,}[\s\S]*$/, '');
    return synced || plain ? { musixmatchId: info.track_id ? String(info.track_id) : undefined, synced: synced || undefined, plain: plain || undefined, match: { title: info.track_name, artist: info.artist_name, duration: info.track_length } } as RawLyrics : null;
  }));
  dispose.push(wrap('genius', 'provider.genius', async (track, signal) => {
    const wordless = !!track.deep && !!signs(track.title), same = wordless ? sameSigns : sameSong;
    const query = track.byTitle ? cleanTitle(track.title) : `${cleanArtist(track.artist.name)} ${wordless ? track.title : cleanTitle(track.title)}`;
    const data = await json<{ response?: { sections?: { hits?: { result?: { url?: string; title?: string; artist_names?: string } }[] }[] } }>(`https://genius.com/api/search/song?${new URLSearchParams({ q: query })}`, signal, { 'User-Agent': UA });
    const hit = (data.response?.sections?.[0]?.hits ?? []).map(item => item.result).find(result => result?.url && /^https:\/\/genius\.com\//.test(result.url) && !/^genius\b/i.test(result.artist_names ?? '') && same(track.title, track.artist.name, result.title ?? '', result.artist_names ?? ''));
    if (!hit?.url) return null;
    const text = extractGenius(await http.text(hit.url, signal, { headers: { 'User-Agent': UA } }));
    return text ? { plain: text, match: { title: hit.title, artist: hit.artist_names } } as RawLyrics : null;
  }));
  return Object.assign(() => { flush(); dispose.reverse().forEach(fn => fn()); cache.clear(); }, {
    flush,
    clear() { clearTimeout(saveTimer); saveTimer = undefined; cache.clear(); stored = {}; storage?.setItem(STORE_KEY, '{}'); extensions.lyrics.orderChanged(); },
    forget(trackId: string) {
      const suffix = `:${trackId}`;
      for (const key of [...cache.keys()]) if (key.endsWith(suffix)) cache.delete(key);
      let changed = false; for (const key of Object.keys(stored)) if (key.endsWith(suffix)) { delete stored[key]; changed = true; }
      if (changed) try { storage?.setItem(STORE_KEY, JSON.stringify(stored)); } catch { /* Memory only. */ }
      extensions.lyrics.forget(trackId);
    },
  });
}
