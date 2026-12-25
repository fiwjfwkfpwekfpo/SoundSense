import type { LyricsMatch, Track } from '../types';
import { artistNames, cleanTitle, sameArtist, uploadTitle } from '../lyrics/lyrics';

export interface Credit { artist: string; title: string }
/** `source`: the only service that named it, against the title of the upload. Not used until another one agrees. */
type Saved = [artist: string, title: string, source?: string];

export function normalizeArtist(name: string): string {
  return String(name || '').replace(/\b(official|vevo|records|topic)\b/gi, '').replace(/\s*-\s*topic$/i, '').replace(/[^\p{L}\p{N}\s&-]/gu, ' ').replace(/\s+/g, ' ').trim().toLowerCase();
}

/** Who performs each track. Uploads are often titled "Artist - Title" and credited to the account that posted them. */
export function creditTracks(tracks: readonly Track[], named?: (trackId: string) => Credit | undefined): Map<string, { artists: string[]; title: string }> {
  const parts = tracks.map(track => ({ track, ...uploadTitle(track) })), known = new Map<string, number>();
  const names = (value: string) => artistNames(value).map(name => ({ name, key: normalizeArtist(name) })).filter(item => item.key);
  for (const { track, left } of parts) for (const { key } of [...names(track.artist.name), ...(left ? names(left) : [])]) known.set(key, (known.get(key) ?? 0) + 1);
  return new Map(parts.map(({ track, title, left, right }) => {
    const credit = named?.(track.id); if (credit) return [track.id, { artists: artistNames(credit.artist), title: credit.title }];
    const own = names(track.artist.name), first = left ? names(left) : [], last = right ? names(right.replace(/\(.*$/, '')) : [];
    const mine = (list: typeof own) => list.some(item => own.some(other => other.key === item.key)), weight = (list: typeof own) => Math.max(0, ...list.map(item => known.get(item.key) ?? 0));
    let artists = own, name = title;
    // "Title - Artist" when the account or a name known from other tracks stands on the right.
    if (left && right && last.length && !mine(first) && (mine(last) || weight(last) > weight(first))) { artists = last; name = left; }
    else if (left && right && first.length && left.length < 80) { artists = first; name = right; }
    return [track.id, { artists: artists.map(item => item.name), title: name }];
  }));
}

/** "Name (Translit) (Ft. Guest (Translit))" → "Name, Guest". */
function plainArtists(value: string): string {
  let text = value.replace(/\s*-\s*topic$/i, ''), before: string;
  do { before = text; text = text.replace(/\s*\((?!\s*(?:ft|feat)\b)[^()]*\)/gi, ''); } while (text !== before);
  return text.replace(/\s*\(?\b(?:ft|feat)\b\.?\s*/gi, ', ').replace(/[()]/g, ' ').replace(/\s+,/g, ',').replace(/\s+/g, ' ').trim();
}

/**
 * Names that lyrics services gave to the songs they found: they list the artist apart from the title.
 * A service that disagrees with the upload may have found another song of the same name, so it is
 * believed when a second service names the same artist, or when the upload names no artist itself
 * and the length fits.
 */
export function createCredits(storage?: Pick<Storage, 'getItem' | 'setItem'>) {
  const KEY = 'ss_credits_v1', LIMIT = 5000;
  let saved: Record<string, Saved> = {}, timer: ReturnType<typeof setTimeout> | undefined;
  try { const value = JSON.parse(storage?.getItem(KEY) ?? '{}'); if (value && typeof value === 'object') saved = value; } catch { /* Collected again as tracks play. */ }
  function flush() { clearTimeout(timer); timer = undefined; try { storage?.setItem(KEY, JSON.stringify(saved)); } catch { /* Memory only. */ } }
  function learn(track: Track, source: string, match: LyricsMatch | undefined) {
    const artist = plainArtists(match?.artist ?? ''), title = cleanTitle(match?.title ?? ''), before = saved[track.id];
    if (!artist || !title || !artistNames(artist).length || before && !before[2]) return;
    const ours = creditTracks([track]).get(track.id)!, names = [...ours.artists, track.artist.name].join(', ');
    // Some catalogue entries have the artist and the title swapped.
    if (sameArtist(names, title) && !sameArtist(names, artist)) return;
    const silent = !uploadTitle(track).left && !/\b(?:ft|feat)\b/i.test(track.title);
    const sure = sameArtist(ours.artists.join(', '), artist) || silent && !!match!.duration && Math.abs(match!.duration - track.duration) <= 2 || !!before && before[2] !== source && sameArtist(before[0], artist);
    if (!sure && before) return;
    saved[track.id] = sure ? [artist, title] : [artist, title, source];
    const ids = Object.keys(saved); for (const id of ids.slice(0, Math.max(0, ids.length - LIMIT))) delete saved[id];
    timer ??= setTimeout(flush, 3000);
  }
  return { learn, flush, get(trackId: string): Credit | undefined { const value = saved[trackId]; return value && !value[2] ? { artist: value[0], title: value[1] } : undefined; } };
}
